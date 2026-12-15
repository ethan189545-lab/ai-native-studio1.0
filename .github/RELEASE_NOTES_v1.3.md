# AI Native Studio v1.3 — 5 个本地大模型（Ollama）+ 云端双模式

> 2026-12-15 · 离线可用 · 零 API Key · 数据不出本机 · 成本 $0

![主页：本地模型 5](https://raw.githubusercontent.com/ethan189545-lab/ai-native-studio1.0/main/docs/screenshots/overview-local.png)

## 本版亮点

- **5 个本地大模型**通过 Ollama 接管主页 5 个模型槽位：**DeepSeek / ChatGPT / Claude / Gemini / Grok**
  （主页徽标不变，但背后全部是本机模型）
- **三种模式**：`MODEL_PROFILE=auto`（默认：检测到 5 个本地模型即本地，否则云端）/ `local`（强制本地）/ `cloud`（强制云端）
- **桌面端自动拉起 Ollama**（local / auto 模式，启动前探测；未运行则自动 `ollama serve`）
- **一键安装脚本**：`scripts/setup-local-models.ps1`（Windows）/ `setup-local-models.sh`（Linux / macOS）
- 主页新增「**本地模型 5**」徽标；模型路由页展示 5 个本地模型健康与角色链，可逐个测试
- 保留 v1.1 的云端能力：`NLP_BASE_URL` + 各 Key、`COMPAT_*` 自定义网关、`PROXY_URL` 代理
- Windows 桌面客户端 + Linux 网页版同步更新到 v1.3.0

## 5 个本地模型（与主页槽位一一对应）

| 主页槽位 | 本地 Ollama 模型 | 定位 | 大小 | 主要角色 |
|---|---|---|---|---|
| **DeepSeek** | `deepseek-r1:1.5b` | 推理 / 规划 | 1.1 GB | planner 首选 |
| **ChatGPT** | `qwen2.5:3b` | 通用对话 / 工具调用 / 中文 | 2.0 GB | executor、subagent 首选 |
| **Claude** | `qwen2.5-coder:3b` | 写作 / 代码 / 审查 | 2.0 GB | critic、composer 首选 |
| **Gemini** | `gemma3:1b` | Google 系轻量模型 | 0.8 GB | memory、reranker、speed 档首选 |
| **Grok** | `llama3.2:3b` | 通用对话 / 工具调用 | 1.9 GB | grok 槽位、备选执行 |

合计约 **7.8 GB** 磁盘；本机 RTX 5060 Laptop（CUDA，约 6.9GB 可用显存）实测 100% GPU 运行，
无独显时可 CPU 运行（更慢）。推荐 8GB 以上显存 / 16GB 内存。

## 安装（Windows 客户端，推荐）

1. 安装 [Ollama](https://ollama.com/download)（Windows 安装包）
2. 拉取 5 个模型（任选其一）：
   - 下载 `AI-Native-Studio-1.3.0-Windows-Client.zip`，解压后运行 `scripts\setup-local-models.ps1`；或
   - 手动执行：
     ```powershell
     ollama pull deepseek-r1:1.5b
     ollama pull qwen2.5:3b
     ollama pull qwen2.5-coder:3b
     ollama pull gemma3:1b
     ollama pull llama3.2:3b
     ```
3. 下载并运行 **`AI-Native-Studio-1.3.0-Setup.exe`**（或便携包 `...Windows-Client.zip` → `安装桌面版.cmd`）
4. 启动「AI Native Studio」：
   - 主页顶栏 5 个模型徽标全部变绿 + 出现「本地模型 5」徽标
   - CEO 卡片显示 `deepseek · deepseek-r1:1.5b`
   - 「模型路由」页可见 5 个本地模型并逐个「测试」

> 若启动时 Ollama 未运行，桌面端会自动拉起；若本地模型不全，`auto` 自动回退到云端目录（需 `.env` 配好 Key）。

## 安装（Linux 网页版）

```bash
tar -xzf AI-Native-Studio-1.3.0-linux-web-x64.tar.gz
cd AI-Native-Studio-1.3.0-linux-web-x64
bash install-web.sh
# 安装 Ollama 后拉取 5 个本地模型
bash scripts/setup-local-models.sh
bash ~/.local/share/ai-native-studio-web/start.sh
```

## 模式切换（`.env`）

配置位置：Windows `%APPDATA%\AI Native Studio\.env`；Linux 网页版 `~/.local/share/ai-native-studio-web/.env`。

```dotenv
MODEL_PROFILE=auto      # auto（默认）| local（强制本地）| cloud（强制云端）
OLLAMA_BASE_URL=http://127.0.0.1:11434/v1
```

切回云端：`MODEL_PROFILE=cloud` + 原有 `NLP_BASE_URL` / 各 Key（或 `COMPAT_*`）即可，无需改代码。

## 实测结果（本机：Ryzen 7 H 255 / RTX 5060 Laptop 8GB / 32GB RAM / Windows 11）

| 槽位 | 模型 | App 内 `/api/models/test` | 对话回复（中文） | 工具调用 |
|---|---|---|---|---|
| DeepSeek | deepseek-r1:1.5b | ✅ 365 ms | 正常（含 reasoning 字段） | ❌ 模板不支持 tools（作规划/推理用） |
| ChatGPT | qwen2.5:3b | ✅ 7.1 s* | 正常 | ✅ `get_weather({"city":"Shanghai"})` |
| Claude | qwen2.5-coder:3b | ✅ 7.4 s* | 正常 | ⚠️ 返回文本 JSON，非结构化 tool_calls（作写作/审查用） |
| Gemini | gemma3:1b | ✅ 141 ms | 正常 | ❌ 模板不支持 tools（作记忆/重排用） |
| Grok | llama3.2:3b | ✅ 7.2 s* | 正常 | ✅ `get_weather({"city":"Shanghai"})` |

\* 首次/切换模型需载入权重（约 5–8 秒，冷启动最长约 60 秒）；同一模型连续调用明显更快。
本地模型在 `/api/models` 的健康探测全部 `ok`（5/5）。

**端到端 Agent 任务**（`POST /api/chat`，balanced）：
- `planner → deepseek-r1:1.5b`，`executor → qwen2.5:3b`（调用 web_search 工具），`composer → qwen2.5-coder:3b`
- 完成时间 **26.2 秒**，`usage.costUsd = 0`，7/7 Agent 在线，无网络 API Key 依赖（联网搜索除外）

**打包验证**：
- 解压 `Windows-Client.zip` → `install-desktop.ps1` 静默安装成功 → 已安装包以 `auto` 启动
  `[model-profile] local (auto) · 本地可用 5/5`，`/api/models` 5 个 provider 全部 `ok`
- 安装后的 Windows 客户端升级到 v1.3 并重启：`version=1.3.0, modelProfile=local`，主页截图见上

## 资产（SHA256 见 `SHA256SUMS-v1.3.txt`）

| 文件 | 大小 | 说明 |
|---|---|---|
| `AI-Native-Studio-1.3.0-Setup.exe` | 147.8 MB | Windows 桌面客户端（Electron，内置后端 + 5 本地模型支持） |
| `AI-Native-Studio-1.3.0-Windows-Client.zip` | 147.8 MB | 免 EXE 便携安装包（解压 → `安装桌面版.cmd`，含 `scripts\setup-local-models.ps1`） |
| `AI-Native-Studio-1.3.0-linux-web-x64.tar.gz` | 41.6 MB | Linux 网页版（内置 Node 运行时） |
| `SHA256SUMS-v1.3.txt` | — | 资产 SHA-256 校验值 |

> 模型权重不随安装包分发（约 7.8GB）；用 `scripts/setup-local-models.ps1` 从 Ollama 拉取。
> 构建注：本网络 Ollama 官方 registry 仅约 0.25MB/s，v1.3 的构建过程使用 ModelScope 镜像 GGUF +
> Ollama 官方 template/params/config 装配（`scripts/assemble-ollama-models.mjs`），与 `ollama pull` 等价、模型名一致。

## 已知限制

- 本地模型为 1.5B–3B 小模型：常识/事实准确性与复杂工具调用弱于云端大模型；重要结论请核对（可在 `.env` 切 `MODEL_PROFILE=cloud` 用云端）。
- 冷启动/切换模型需 5–8 秒（首次载入可能更久）；建议一次任务内使用同一模型以减少切换。
- 本地模式无图像生成模型（`generate_image` 不可用）；需图像生成请切云端（Grok 图像模型）。
- 本地模式要求本机已安装 Ollama 且有足够磁盘（~8GB）/ 内存；无 Ollama 时 `auto` 自动走云端。
- Windows 安装包未签名，SmartScreen 提示时选「更多信息 → 仍要运行」。
- 本次发布提供 Windows 客户端 + Linux 网页版；Linux/macOS 桌面客户端仍待后续平台构建验证。

MIT License.
