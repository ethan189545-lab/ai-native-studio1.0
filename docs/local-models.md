# 本地大模型（v1.3）

AI Native Studio v1.3 内置 **5 个本地大模型** 支持：通过 [Ollama](https://ollama.com) 在本机运行，
对应主页顶部的 5 个模型槽位（DeepSeek / ChatGPT / Claude / Gemini / Grok），无需云端 API Key，
数据不出本机。同时保留云端（兔子API / 任意 OpenAI 兼容网关）模式，可随时切回。

## 1. 模型映射

| 主页槽位 | 本地模型（Ollama） | 定位 | 约大小 | 主要角色 |
|---|---|---|---|---|
| **DeepSeek** | `deepseek-r1:1.5b` | 推理 / 规划 | ~1.1 GB | planner 首选 |
| **ChatGPT** | `qwen2.5:3b` | 通用对话 / 工具调用 / 中文 | ~1.9 GB | executor、subagent 首选 |
| **Claude** | `qwen2.5-coder:3b` | 写作 / 代码 / 审查 | ~1.9 GB | critic、composer 首选 |
| **Gemini** | `gemma3:1b` | Google 系轻量模型 | ~0.8 GB | memory、reranker、speed 档首选 |
| **Grok** | `llama3.2:3b` | 通用对话 / 工具调用 | ~2.0 GB | grok 槽位、备选执行 |

合计约 **7.7 GB** 磁盘；推荐 8 GB 以上显存（本机 RTX 5060 Laptop 实测可用），无独显时可用 CPU 运行但更慢。

> 本地小模型（1.5B–3B）用于**离线可用 / 数据私密 / 零成本**场景；需要最强能力可在 `.env` 设置
> `MODEL_PROFILE=cloud` 切回云端大模型（或 `auto` 自动选择）。

## 2. 一键安装（5 个模型）

先安装 Ollama（<https://ollama.com/download>，Windows 安装包 / macOS `.dmg` / Linux 脚本），然后：

**Windows**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-local-models.ps1
```

**Linux / macOS**

```bash
bash scripts/setup-local-models.sh
```

脚本会：启动 Ollama 服务（若未运行）→ 依次 `ollama pull` 5 个模型 → 列出结果。
下载可断点续传，失败重跑即可。

手动安装等价命令：

```bash
ollama pull deepseek-r1:1.5b
ollama pull qwen2.5:3b
ollama pull qwen2.5-coder:3b
ollama pull gemma3:1b
ollama pull llama3.2:3b
```

## 3. 模式切换（`.env`）

```dotenv
# auto（默认）= 启动时探测 Ollama：5 个本地模型齐全 → 本地；否则 → 云端
# local = 强制本地 Ollama 目录（5 个槽位全部走本地模型）
# cloud = 强制云端 / 自定义网关（兔子API、任意 OpenAI 兼容网关）
MODEL_PROFILE=auto
OLLAMA_BASE_URL=http://127.0.0.1:11434/v1
```

| 模式 | 行为 |
|---|---|
| `auto` | 启动时请求 `http://127.0.0.1:11434/api/tags`；5 个模型都在 → 用本地目录；否则用云端目录 |
| `local` | 强制使用 `src/config/models.local.json`（5 个本地模型，成本显示 $0） |
| `cloud` | 强制使用 `src/config/models.json`（云端/自定义网关） |

`.env` 位置：

- Windows 桌面客户端（v1.3）：`%APPDATA%\AI Native Studio\.env`
- Linux 桌面客户端（v1.4）：`~/.config/AI Native Studio/.env`
- macOS 桌面客户端（v1.4）：`~/Library/Application Support/AI Native Studio/.env`
- Linux 网页版：`~/.local/share/ai-native-studio-web/.env`
- 源码 / Web 模式：项目根目录 `.env`

修改后重启 App（或重启 `node server.mjs`）生效。

## 4. 运行机制

- **桌面端（Electron）**：`MODEL_PROFILE=local|auto` 时，启动前自动探测 Ollama；未运行则自动执行
  `ollama serve`（查找 `%LOCALAPPDATA%\Programs\Ollama\ollama.exe` / PATH），最多等待 15 秒。
- **网页端 / 源码**：需自行保持 `ollama serve` 运行（安装脚本会拉起）。
- **模型目录**：`src/config/models.local.json`（5 个 provider 各 1 个本地模型 + 4 档路由链路）。
  云端目录仍为 `src/config/models.json`。
- **成本**：本地模型单价为 0，`/api/cockpit` 与 `llm_calls` 中成本为 $0。
- **自动切换**：`auto` 模式要求 5 个模型全部可用才切本地；缺任意一个回退云端（启动日志会显示
  `[model-profile] local|cloud (auto)`）。

## 5. 验证

```powershell
# 1) Ollama 侧
curl http://127.0.0.1:11434/api/tags
ollama list

# 2) App 侧（默认 8787 端口；桌面端为随机端口，见进程参数）
curl http://127.0.0.1:8787/api/health     # modelProfile = "local"；providers 5 个 hasKey=true
curl http://127.0.0.1:8787/api/models     # 每个 provider 的 health.status = "ok"
```

在 App 界面：
- 主页顶栏 5 个模型徽标全部为绿色（本机 Ollama 健康探测通过）；
- 首页组织视图 CEO 卡片模型徽标显示 `chatgpt · qwen2.5:3b`（balanced 档）；
- 「模型路由」页可见 5 个本地模型、健康状态与路由链，并可逐个点「测试」。

## 6. 常见问题

| 现象 | 处理 |
|---|---|
| 主页 5 个模型都是红色、`/api/health` 显示 `modelProfile=cloud` | Ollama 未运行或 5 个模型未拉全；运行 `scripts/setup-local-models.ps1` 后重启 App |
| 本地回复慢 / 只用 CPU | 显存不足会回退 CPU；可关闭其他占显存程序，或设置 `OLLAMA_NUM_PARALLEL=1`、`OLLAMA_MAX_LOADED_MODELS=1` 减少换出 |
| 首次调用某模型慢（10s+） | Ollama 首次载入模型需要数秒；之后命中缓存 |
| 图像生成失败 | 本地模式无图像模型（5 个都是对话模型）；切 `MODEL_PROFILE=cloud` 用云端 Grok 图像模型 |
| 工具调用偶发不稳定 | 1.5B–3B 小模型的工具调用能力有限；路由链会自动尝试下一个本地模型 |
| 想用更强的模型 | 把 `MODEL_PROFILE=cloud`，并配置 `NLP_BASE_URL` + 各 Key（兔子API 等）；或把 `models.local.json` 中的模型 id 换成更大的 Ollama 模型（如 `qwen2.5:7b`、`deepseek-r1:7b`） |

## 7. 自定义本地模型

编辑 `src/config/models.local.json`（桌面端安装目录为 `resources/app/src/config/models.local.json`）：

1. `providers[].models[].id` 改成你 `ollama list` 里的模型名（例如 `qwen2.5:7b`）；
2. `roles` 中把对应 `[providerId, modelId]` 同步改掉；
3. 重启 App。`scripts/local-models.json` 记录默认清单，可按需更新。

## 8. v1.3 变更摘要

- 新增本地模型目录 `models.local.json` 与 `MODEL_PROFILE=auto|local|cloud` 自动探测；
- 5 个模型槽位（DeepSeek / ChatGPT / Claude / Gemini / Grok）本地化，主页与模型页自动展示本地模型；
- Electron 桌面端自动拉起 Ollama；
- 新增 `scripts/setup-local-models.ps1|sh` 一键安装 5 个模型；
- 保留 v1.1 的云端 / 自定义网关（`COMPAT_*`）与代理（`PROXY_URL`）能力；`auto` 模式自动回退。

## 9. v1.4 变更（Linux / macOS 桌面客户端）

- 新增 **Linux x64 桌面客户端**（`AI-Native-Studio-1.4.0-linux-x64.tar.gz`，`bash install-linux.sh`）；
- 新增 **macOS 桌面客户端**：Apple Silicon arm64 与 Intel x64 两个安装包（macOS 13+，`bash install-macos.command`）；
- 与 v1.3 相同的 5 个本地模型与 `MODEL_PROFILE=auto|local|cloud` 逻辑；桌面端自动拉起 Ollama；
- Linux 安装目录 `~/.local/share/ai-native-studio-app`；macOS 安装目录 `~/Applications/AI Native Studio.app`；
- 客户端包内 `scripts/setup-local-models.sh` 可一键拉取 5 个本地模型（Linux 安装后位于
  `~/.local/share/ai-native-studio-app/scripts/`；macOS 位于 `AI Native Studio.app/Contents/Resources/app/scripts/`）。
