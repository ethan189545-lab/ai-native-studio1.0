# AI Native Studio · 原生智能工作台

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-22%2B-3c873a.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-6a5acd.svg)](#31-环境要求)

> 本地运行、零 npm 依赖、多模型编排的 AI Native 产品原型；最终形态是 **「AI Native 公司运转台」**。
> 7 个 Agent 组织视图 + 本机/云电脑算力 + 多引擎联网搜索 + 飞书/企业微信/个人微信通知，开箱即用、无需配置工作区。

![公司运转台](docs/screenshots/overview.png)

| 工作台：真实对话 + 引用 + 生成式 UI | AI 控制 AI 团队 |
|---|---|
| ![工作台](docs/screenshots/console.png) | ![AI 团队](docs/screenshots/agents.png) |

- **License**：MIT（可自由使用、修改、商用，保留版权声明）
- **版本**：v1.4.0（2026-12-21 · **Linux / macOS 桌面客户端** + 5 个本地大模型 + 云端双模式）
- **技术栈**：Node.js 22+（后端仅 `node:` 内置模块 + 原生 `fetch`）、原生 ES Modules + 手写 CSS（无框架 / 无构建 / 无 CDN / **零 npm 依赖**）
- **模型网关**：5 个本地 Ollama 模型（DeepSeek / ChatGPT / Claude / Gemini / Grok 槽位）或任意 OpenAI 兼容云端网关，`MODEL_PROFILE=auto|local|cloud` 一键切换
- **数据**：本机 `data/` 目录（JSON 文档存储），不出本机
- **界面**：简体中文 · 深色专业风 · 桌面与手机响应式
- **默认首页**：`#/overview` 公司运转台（多 Agent 组织视图，导航第一项）
- **开箱即用**：工作区默认用户主目录、无需配置；联网搜索无需 API Key
- **桌面客户端**：Windows（v1.3 `Setup.exe`）、**Linux x64 与 macOS（Apple Silicon / Intel）v1.4**，Electron 原生窗口
- **本地模型**：5 个 Ollama 模型（约 7.7GB）开箱即用，离线/零成本/数据不出本机 → [本地模型指南](docs/local-models.md)

配套文档：[本地模型指南](docs/local-models.md) · [架构说明](docs/architecture.md) · [10 分钟演示脚本](docs/demo-guide.md) ·
[能力框架 26 项对照表](docs/framework-mapping.md) · [手机访问与 PWA](docs/phone-access.md) · [消息集成指南](docs/integrations.md) · [团队协作契约](CONTRACT.md) · [安装包说明](packaging/README-PORTABLE.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)

---

## 目录

1. [产品定位](#1-产品定位)
2. [能力总览（六大块 26 项）](#2-能力总览六大块-26-项)
3. [快速开始](#3-快速开始)
4. [公司运转台、本机算力与集成能力](#4-公司运转台本机算力与集成能力)
5. [手机访问与手机控制](#5-手机访问与手机控制)
6. [功能与页面](#6-功能与页面)
7. [模型与路由](#7-模型与路由)
8. [安全与隐私](#8-安全与隐私)
9. [目录结构](#9-目录结构)
10. [脚本与命令](#10-脚本与命令)
11. [常见问题（FAQ）](#11-常见问题faq)
12. [验收清单](#12-验收清单)
13. [已知限制与风险](#13-已知限制与风险)

---

## 1. 产品定位

**AI Native** 不是"给现有软件加一个 AI 按钮"，而是把大模型作为系统的核心逻辑单元：

1. **意图驱动**：用户说目标，而不是点菜单、填表单；
2. **自主执行**：系统把目标拆成步骤，调用工具真实完成任务；
3. **数据飞轮**：每次运行沉淀轨迹、成本、反馈与评测数据，反馈驱动提示词与模型路由持续优化。

AI Native Studio 把这套理念做成了一个**可双击运行的本地产品原型**：模型编排、Agent 运行时、
工具与审批、RAG 知识库、长期记忆、生成式 UI、AI 控制 AI 团队、可观测、评测进化、手机控制，
全部真实对接模型与本地数据——**没有假数据、没有 TODO 占位**。

**最终形态是一个「AI Native 公司运转台」**：打开默认首页 `#/overview` 即可看到 7 个 Agent 的组织视图（CEO 居中调度 + 6 个业务 Agent）、真实任务与动态时间线、本机 CPU/内存/磁盘、可接入的云电脑（SSH 远程主机）、多引擎联网搜索（中文 360/百度 + Bing，英文 Bing）与飞书/企业微信消息集成；工作区默认就是用户主目录，开箱即用、无需配置。

---

## 2. 能力总览（六大块 26 项）

对照「智能内生 / 数据飞轮 / 人机协同 / 持续进化 + 可信底座」框架，能力矩阵共 **26 项**，
当前**已实现 18 项、部分实现 7 项、演示级 1 项**（完成度按「已实现 / 总数」= 69%）。
逐项实现位置与验证方式见 [docs/framework-mapping.md](docs/framework-mapping.md)，
也可以启动后打开 **能力矩阵页** `#/capabilities` 逐项点击验证（状态徽标说明 · 证据可核对 · 链接可跳转）。

| 块 | 主题 | 项数 | 状态 |
|---|---|---:|---|
| A | 底层架构与模型编排（智能内生） | 5 | 4 已实现 / 1 部分实现 |
| B | 意图驱动的交互 | 4 | 3 已实现 / 1 部分实现 |
| C | 自主任务与执行能力 | 4 | 2 已实现 / 2 部分实现 |
| D | 数据飞轮与持续进化 | 4 | 2 已实现 / 1 部分实现 / 1 演示级 |
| E | 可信、安全、可控 | 5 | 4 已实现 / 1 部分实现 |
| F | 开发者与运维配套 | 4 | 3 已实现 / 1 部分实现 |
| **合计** | — | **26** | **18 / 7 / 1** |

可演示的完整闭环：

- **说目标就执行**：规划 → 知识库检索（带 `[1][2]` 引用）→ 工具调用（文件/命令/HTTP/图像/手机）→ 审查 → 流式回答；
- **高风险动作人工审批**：执行本机命令、操作手机等中高风险动作暂停等待批准，超时自动拒绝；
  写文件默认低风险自动执行（写入前自动备份），可在设置页调为「全部审批」；
- **四种模型能力**：按角色路由、四档策略（质量/均衡/速度/成本）、失败自动降级、成本实时记录；
- **AI 控制 AI**：团队模式下总控拆解任务，最多 4 个不同模型的子代理并行/依赖协作，独立审查后汇总；
- **数据飞轮**：点赞/点踩/纠正 → 负反馈箱 → 提示词优化草案 → 人工激活 → 评测对比；
- **可观测可审计**：运行瀑布流、P50/P95、token/成本、按供应商成本占比、哈希链审计 + JSONL 导出；
- **手机可用**：手机浏览器直接访问工作台，电脑端可通过 ADB 实时查看并控制安卓手机；
- **公司运转台**：7 个 Agent 组织视图、任务 / 动态时间线、本机算力、云电脑、联网搜索与消息集成一屏总览（`#/overview`）；
- **本机与云电脑**：真实采集 CPU/内存/磁盘/进程与 ADB；SSH 远程主机可添加 / 测试 / 远程执行命令（高风险需审批）；
- **联网搜索**：零依赖多引擎聚合（中文 360/百度 + Bing、英文 Bing），结果带真实 URL 与来源，AI 工具 `web_search` 已接入；
- **消息集成**：飞书 / 企业微信群机器人 / 通用 webhook，运行完成、审批、错误可实时推送（未配置时中文优雅提示）。

---

## 3. 快速开始

### 3.0 桌面 App 安装（推荐普通用户，无需浏览器）

> **桌面版是原生 App 窗口**：双击打开独立应用（Electron 内置窗口 + 本地后端），不是浏览器网页。

| 平台 / 形态 | 版本 | 下载（GitHub Releases） | 安装 |
|---|---|---|---|
| **Windows 10/11 x64 · 桌面客户端** | **v1.3** | `AI-Native-Studio-1.3.0-Setup.exe`（或 `...-Windows-Client.zip`） | 双击安装 → 桌面 App 窗口 |
| **Linux x64 · 桌面客户端** | **v1.4** | `AI-Native-Studio-1.4.0-linux-x64.tar.gz` | 解压 → `bash install-linux.sh` → 应用菜单启动 |
| **macOS 13+ · Apple Silicon** | **v1.4** | `AI-Native-Studio-1.4.0-macos-arm64.tar.gz` | 解压 → `bash install-macos.command` |
| **macOS 13+ · Intel** | **v1.4** | `AI-Native-Studio-1.4.0-macos-x64.tar.gz` | 解压 → `bash install-macos.command` |
| **Linux x64 · 网页版** | **v1.3** | `AI-Native-Studio-1.3.0-linux-web-x64.tar.gz` | 解压 → `bash install-web.sh`（服务器/无桌面环境） |

下载页：<https://github.com/ethan189545-lab/ai-native-studio1.0/releases>

**Linux / macOS 桌面客户端安装（v1.4）**：

```bash
# Linux x64
tar -xzf AI-Native-Studio-1.4.0-linux-x64.tar.gz
cd AI-Native-Studio-1.4.0-linux-x64 && bash install-linux.sh

# macOS（Apple Silicon 选 arm64；Intel 选 x64）
tar -xzf AI-Native-Studio-1.4.0-macos-arm64.tar.gz
cd AI-Native-Studio-1.4.0-macos-arm64 && bash install-macos.command
```

- Linux：装到 `~/.local/share/ai-native-studio-app`，创建应用菜单项；启动器自动带 `--no-sandbox`；需系统有 `libgtk-3` / `libnss3` / `libgbm1` / `libasound2`（主流桌面发行版自带）。
- macOS：装到 `~/Applications/AI Native Studio.app`；未签名，首次打开若被拦 → 右键「打开」；脚本已尝试移除 quarantine 并修复可执行位。
- 两者均**内置 5 个本地模型支持**（同 v1.3）：装好 Ollama 后运行安装包内 `scripts/setup-local-models.sh`（Linux：`~/.local/share/ai-native-studio-app/scripts/`；macOS：`~/Applications/AI Native Studio.app/Contents/Resources/app/scripts/`）或直接 `ollama pull` 5 个模型，重启 App 即自动切本地。
- 架构：macOS 提供 Apple Silicon（arm64）与 Intel（x64）两包，要求 macOS 13+；Linux 为 x64（glibc 桌面发行版）。

安装后：
1. 首次启动会自动生成配置文件：
   - Windows 桌面版：`%APPDATA%\AI Native Studio\.env`
   - Linux 桌面版：`~/.config/AI Native Studio/.env`
   - macOS 桌面版：`~/Library/Application Support/AI Native Studio/.env`
   - Linux 网页版：`~/.local/share/ai-native-studio-web/.env`
   - 源码/Web 模式：项目根目录 `.env`
2. 默认 `MODEL_PROFILE=auto`：检测到 5 个本地 Ollama 模型就用本地（无需 Key）；否则回退云端（在 `.env` 填 Key / `COMPAT_*`）。
3. 桌面版数据保存在用户数据目录 `data/`，网页版在项目/安装目录 `data/`。

桌面版详细说明见 [desktop/README-DESKTOP.md](desktop/README-DESKTOP.md)。

自行构建：

```powershell
npm install
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-win-client.ps1     # Windows 客户端 + Setup.exe + 便携包
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-unix-clients.ps1    # Linux x64 + macOS x64/arm64 客户端
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build-web-linux.ps1    # Linux 网页版（内置 Node）
```

> Web 模式（浏览器/手机访问）仍可用：`node server.mjs` 或 `bash start.sh`。

### 3.0.1 本地 5 模型（v1.3 起，Ollama）

v1.3 起，主页顶部的 **5 个模型槽位** 可全部由本机 Ollama 驱动，无需 API Key、离线可用、成本 $0：

| 主页槽位 | 本地模型 | 定位 | 大小 |
|---|---|---|---|
| DeepSeek | `deepseek-r1:1.5b` | 推理 / 规划 | ~1.1GB |
| ChatGPT | `qwen2.5:3b` | 通用对话 / 工具调用 | ~1.9GB |
| Claude | `qwen2.5-coder:3b` | 写作 / 代码 / 审查 | ~1.9GB |
| Gemini | `gemma3:1b` | 轻量问答 / 记忆 / 重排 | ~0.8GB |
| Grok | `llama3.2:3b` | 通用对话 / 子代理 | ~2.0GB |

**一键安装 5 个模型**（需先装 [Ollama](https://ollama.com/download)）：

```powershell
# Windows
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-local-models.ps1
```
```bash
# Linux / macOS
bash scripts/setup-local-models.sh
```

**模式切换**（`.env`）：`MODEL_PROFILE=auto`（默认，检测到 5 个本地模型即用本地，否则云端）/ `local`（强制本地）/ `cloud`（强制云端）。
桌面客户端启动时会自动拉起 Ollama；本地模型目录为 `src/config/models.local.json`。

![本地模型模式主页（v1.3）](docs/screenshots/overview-local.png)

完整说明（映射、验证、常见问题、换成更大模型）见 **[docs/local-models.md](docs/local-models.md)**。

### 3.1 环境要求

| 项目 | 要求 | 说明 |
|---|---|---|
| 操作系统 | Windows 10/11 x64（v1.3）；Linux x64、macOS 13+（Intel / Apple Silicon，v1.4） | 安装包内置 Electron + Node 后端，普通用户无需 Node.js |
| Node.js（仅源码/Web 模式） | **22 或更高** | 检查：`node -v`；安装：<https://nodejs.org/> |
| 模型 Key（云端模式） | 任意 OpenAI 兼容网关的 Key（5 组：DeepSeek / ChatGPT / Claude / Gemini / Grok） | 桌面版在用户数据目录 `.env` 配置；缺哪组就自动跳过哪家 |
| 本地模型（v1.3） | [Ollama](https://ollama.com/download) + 5 个模型（约 7.7GB，推荐 8GB 显存） | 一键脚本 `scripts/setup-local-models.ps1`；不需要任何 Key |
| 可选 | Android 手机 + `adb` | 仅"手机控制"功能需要；无手机也可正常使用其他功能 |

> **运行时零 npm 依赖**（桌面版已打包 Electron，源码/Web 模式无需 `npm install`）；`npm install` 只用于构建桌面安装包。

### 3.2 配置模型 Key（`.env`）

把 `.env.example` 复制为 `.env`（若已存在则直接编辑）。内容格式：

```dotenv
# OpenAI 兼容网关地址（示例为 gateway；可换成任意兼容 /v1/chat/completions 的网关）
NLP_BASE_URL=http://127.0.0.1:9/v1

# 5 组供应商 Key（每组一个 Key）
DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
CHATGPT_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
CLAUDE_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GEMINI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GROK_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# 可选：端口（默认 8787）
PORT=8787
```

说明：

- **Claude 分组受限**：该分组 Key 限定 Claude Code 官方客户端，直连网关返回 403。系统已标记
  `restricted` 并在默认路由中自动跳过（模型页显示"受限"），不影响其他 4 家正常使用。
- **GEMINI 偶发 429 限流**：路由失败会自动降级到其他供应商，属于已知风险，不影响演示。
- 修改 `.env` 后需重启服务生效。
- **安全**：`.env` 已被 `.gitignore` 忽略；任何接口/日志只显示脱敏 Key，不会回传完整 Key。

### 3.3 写入演示种子数据（首次运行）

```powershell
node scripts/seed.mjs
```

输出示例：

```text
【知识库】集合「AI Native 能力框架」：已创建
  ＋ AI Native 六大能力框架总览（新写入 5 块）
  ＋ AI Native Studio 产品自述（新写入 4 块）
  ＋ AI Native 能力矩阵逐项说明（26 项）（新写入 7 块）
【评测用例】4 条演示用例
【全局记忆】3 条示例记忆
【自定义工具】local_health_check：已创建（HTTP GET 本机 /api/health，风险 low）
种子数据就绪：知识库 3 篇文档 / 16 个分块；评测用例 4 条；全局记忆 3 条；自定义工具 1 个；提示词 14 个。
```

- **幂等**：重复执行不会产生重复数据（按标题/名称/内容判重），输出中会显示"已存在"。
- **不破坏数据**：只补充缺失的演示数据，不清空、不覆盖会话/运行/反馈等用户数据。
- 种子包括：知识库集合「AI Native 能力框架」+ 3 篇文档（供 RAG 引用）、4 条评测用例、
  3 条全局记忆、1 个示例自定义 HTTP 工具；首次执行还会初始化系统默认提示词与设置。

### 3.4 启动（源码 / Web 模式）

桌面 App 用户无需本节，直接双击「AI Native Studio」快捷方式即可。

方式一（Windows 双击）：文件资源管理器中双击 **`start.cmd`**。

方式二（命令行，跨平台）：

```powershell
node server.mjs        # 或 ./start.sh（Linux/macOS）
```

启动后浏览器访问 <http://127.0.0.1:8787>（Web 模式）；手机同 Wi-Fi 可访问局域网地址。

启动后控制台会打印本地地址、局域网地址与各供应商 Key 状态：

```text
╭──────────────────────────────────────────────────────╮
│  AI Native Studio · 原生智能工作台                    │
╰──────────────────────────────────────────────────────╯
本地:   http://127.0.0.1:8787
局域网: http://192.168.x.x:8787   ← 手机访问
模型:   DeepSeek:✓  ChatGPT:✓  Claude:✓  Gemini:✓  Grok:✓
路由模块: chat ✓ | runs ✓ | ... | devices ✓ | search ✓ | notify ✓ | machine ✓ | cockpit ✓ | integrations ✓（共 20 个）
```

打开浏览器访问 **<http://127.0.0.1:8787>** 即可（默认进入公司运转台 `#/overview`）。
工作区默认是**用户主目录**（`%USERPROFILE%`），无需任何配置。
`start.cmd` 默认会在 3 秒后自动打开浏览器
（设置环境变量 `ANS_NO_BROWSER=1` 可关闭）；`Ctrl+C` 或关闭窗口停止服务。

### 3.5 验证安装（端到端冒烟）

保持服务运行，另开一个终端：

```powershell
node scripts/smoke.mjs
```

冒烟共 **42 项**检查（基础 / 平台 / 公司运转台与本机·云电脑·联网搜索·消息集成 / 知识库 / 记忆 / 上传 / 真实对话 / 团队 / 评测 / 设备 / 安全），全部通过时输出：

```text
冒烟结果汇总  共 42 项 · 通过 42 · 失败 0 · 警告 0
✓ 全部冒烟项通过 （42/42）
```

- 约需 60~120 秒，会产生少量真实模型调用费用（评测 1 条用例 + 1 次单 Agent 对话 + 1 次团队运行，实测约 $0.02），并包含 1 次真实联网搜索。
- `cockpit` 分组含一次真实联网搜索；网络不可用时可用 `$env:SMOKE_SKIP_SEARCH='1'` 跳过该单项。
- 冒烟会创建并自动清理自己的测试数据（知识库/记忆/上传/评测用例/会话/远程主机）；会保留 1 条反馈与 1 次评测运行作为证据。
- 若服务不在默认地址/端口：`$env:SMOKE_BASE_URL='http://127.0.0.1:8806'; node scripts/smoke.mjs`（或 `$env:SMOKE_PORT='8806'`）。
- 只跑部分分组（开发调试）：`$env:SMOKE_ONLY='base,platform'; node scripts/smoke.mjs`；怀疑失败原因时加 `$env:SMOKE_DEBUG='1'` 输出堆栈。

---

## 4. 公司运转台、本机算力与集成能力

> 最终形态的首页是 **公司运转台 `#/overview`**（导航第一项、默认首页）：一屏掌握「多 Agent 组织 + 本机/云电脑 + 联网搜索 + 消息集成」。

### 4.1 公司运转台首页（`#/overview`）

- **顶部状态**：品牌 + 实时时钟（Asia/Shanghai）+ `X/7 Agent 在岗` + 本地 CPU / 云电脑 / 搜索 / 集成状态徽标；
- **组织视图**：CEO Agent 居中（总控、所用模型、全局 KPI），6 个业务 Agent（电商 / 内容 / 开源 / 投资 / 运营 / 助理）
  以发光连接线展示协作关系；每张卡片含职责、状态点、主 KPI、次级指标、最近任务、上次活跃与「派活」按钮
  （点击跳到工作台并预填目标，走真实 Agent 执行链路）；
- **任务与动态**：最近任务（点击跳转对应运行/会话）与 Agent 动态时间线（运行 / 工具 / 审批 / 反馈 / 评测）；
- **右侧栏**：本机电脑（CPU / 内存 / 磁盘 / 主机名 / 工作目录 / ADB）、云电脑 / 远程主机、联网搜索、消息集成；
- **数据来源**：`GET /api/cockpit` 聚合接口，所有数字来自真实集合（runs / llm_calls / tool_calls / traces / feedback /
  eval_runs 等），**没有数据就是 0 / 空数组**；任务归属按团队模式/关键词粗略推断并标注 `inferred: true`；
  页面每 30 秒轮询刷新，单卡片失败只降级该卡片、不整页挂；
- 顶部标签页可按 Agent 视角筛选（总览 / 电商 / 内容 / 开源 / 投资 / AI 工作 / 待办）。

### 4.2 本机与云电脑（算力）

- **本机实时信息**：`GET /api/machine/local` 返回真实 CPU 型号/核数/负载、内存、磁盘、Top 进程、主机名、Node 版本、
  ADB 状态；Windows 下用一次 PowerShell CIM 查询（失败自动降级到 `node:os`，5 秒缓存），**永不抛错**；
- **无需配置工作区**：Agent 文件工具的默认工作目录就是**用户主目录**（`%USERPROFILE%` / `~`），
  开箱即用；如需隔离可用环境变量 `ANS_WORKSPACE_DIR` 覆盖（路径沙箱限制在该目录内）；
- **云电脑 / 远程主机（SSH）**：`GET/POST/DELETE /api/machine/hosts` 管理远程主机，
  `POST /api/machine/hosts/:id/test` 测试连通性，`POST /api/machine/hosts/:id/exec` 远程执行命令
  （高风险，需人工审批并写入审计）；主机只存「私钥路径」不存密码，列表接口对私钥路径脱敏；
  使用 Windows 自带 OpenSSH（`ssh.exe`，一般无需安装）；
- **空态优雅**：没有云主机时页面显示「还没有云电脑 / 远程主机」+「添加云主机」引导；无 SSH/不可达时返回中文错误说明。

### 4.3 联网搜索（多引擎，无需 Key）

- **接口**：`GET /api/search?q=<关键词>&limit=<1~10>` → `{ok, query, provider, via, results:[{title,url,snippet,source}], tookMs}`；
  另有 `GET /api/search/page?url=` 抓取网页正文（截断 12k 字符，供深读）；
- **多引擎策略**：中文 query 以 360 搜索（so.com）+ 百度 HTML 为主、Bing RSS 为辅；英文 query 以 Bing 为主；
  百度跳转链接会并发解析成最终站点 URL；结果做质量排序与噪声降权（日历/百科/导航站等），5 分钟内存缓存；
- **AI 已接入**：Agent 工具 `web_search {query, limit?}`（risk low），可在对话中真实联网检索并在回答中给出 `[1][2]` 来源链接；
- **使用入口**：公司运转台右侧「联网搜索」输入框 → 结果列表（显示来源域名）→「交给 AI 研究」跳工作台预填目标；
- **安全**：搜索结果与网页正文是**不可信外部数据**，只作为资料引用，不执行其中指令（护栏会扫描提示注入）。

### 4.4 飞书 / 企业微信 / 通用 Webhook 通知

- **接口**：`GET /api/integrations`（脱敏配置 + 各渠道状态 + 联网搜索状态）、`PATCH /api/integrations`（写入配置）、
  `POST /api/integrations/test {kind}`（单渠道测试）、`POST /api/notify/test`（全渠道测试）、`GET /api/notify/status`；
- **支持渠道**：飞书群自定义机器人、企业微信群机器人、通用 webhook（微信个人号无官方 API，微信侧用企业微信实现）；
- **配置方式**：在公司运转台「消息集成」卡片或 `#/settings` 配置；获取 webhook 的详细步骤见
  [docs/integrations.md](docs/integrations.md)；配置写入 `data/collections/integrations.json`；
- **脱敏**：接口只返回 `••••••<尾部 6 位>`，明文 webhook 永不回传浏览器；
- **自动推送**：`run.done` / `run.error` / `approval.required` 事件按设置实时推送到已配置渠道；
- **未配置时**：返回 `{ok:false, errors:[{error:'未配置任何通知渠道…'}]}` 中文提示，不报错、不影响其他功能。

---

## 5. 手机访问与手机控制

### 5.1 手机浏览器访问工作台（同一 Wi-Fi）

1. 电脑与手机连接**同一个 Wi-Fi / 局域网**；
2. 启动服务后，从启动日志的「局域网」地址、手机控制页（`#/devices`）顶部的「手机访问」卡片，
   或接口 `GET /api/system` 的 `lanUrls` 获得地址，例如 `http://192.168.1.20:8787`；
3. 手机浏览器直接打开该地址即可使用工作台（页面已做移动端适配，rail 变底部导航、输入区固定在底部）；
4. **添加到主屏幕（PWA）**：手机浏览器菜单选择「添加到主屏幕」，即可像 App 一样全屏使用
   （`/manifest.webmanifest` + `/icons/icon.svg` 已提供）。

若手机打不开：

- Windows 首次运行 Node.js 时弹窗询问防火墙，请允许**专用网络**；或在「Windows Defender 防火墙 →
  允许应用通过防火墙」中勾选 Node.js；
- 确认电脑与手机在同一网段（手机开热点给电脑、或公司网络隔离客户端时无法互访）；
- 公司/公共 Wi-Fi 常启用 AP 隔离，建议用手机热点或家用路由器；
- 检查地址端口与服务一致（默认 8787）。

**安全提示**：服务绑定 `0.0.0.0` 且无登录鉴权，请仅在可信局域网内使用，**不要暴露到公网**。

详细步骤（含防火墙、USB 调试、无线 adb）见 [docs/phone-access.md](docs/phone-access.md)。

### 5.2 手机控制（ADB）

打开 `#/devices` 页面：

1. 手机开启「开发者选项 → USB 调试」，用 USB 线连接电脑并在手机上点「允许 USB 调试」；
2. 页面会显示 ADB 状态、设备列表与截图镜像（默认每 3 秒刷新）；
3. 支持：点击/拖拽（按截图像素自动换算坐标）、返回/主页/最近任务/唤醒/解锁、打开 App、输入文本、打开链接；
4. 也可以点「让 AI 操作手机」跳到工作台，由 Agent 规划并执行手机操作（UI 操作类工具会先请求审批）；
5. 无线调试（Android 11+）：先在手机开启「无线调试」，再用「无线连接」输入 `IP:端口`。
   `adb.exe` 探测顺序：环境变量 `ANS_ADB_PATH` → 项目相对路径 `../scrcpy/scrcpy-win64-v5.0.1/adb.exe` → PATH → 常见 SDK 路径。

> 没有手机/ADB 不影响其他功能：设备页会显示引导与"未发现设备"，接口返回结构化中文提示而不是报错崩溃。

---

## 6. 功能与页面

| 页面 | 地址 | 主要功能 |
|---|---|---|
| 公司运转台 | `#/overview` | **默认首页**：7 个 Agent 组织视图（CEO 居中 + 6 业务 Agent）、任务与动态时间线、本机 CPU/内存/磁盘、云电脑 / 远程主机、联网搜索、消息集成状态；「派活」跳工作台预填目标 |
| 工作台 | `#/console` | 说目标即开始；会话管理；流式回答；计划/步骤实时状态；右侧上下文栏（计划、工具时间线、审批卡、记忆命中、引用来源）；置信度/路由/成本徽标；生成式 UI（表格/指标卡/图表/表单/卡片/时间线）；图片附件（视觉模型）；语音输入（浏览器支持时）；团队模式开关 + AI 团队面板；停止/重连/刷新恢复 |
| 知识库 | `#/knowledge` | 集合管理；文档列表；粘贴文本或上传 `.md/.txt/.csv/.json`；检索测试（真实 BM25 片段 + 得分 + 来源）；文档删除 |
| 记忆 | `#/memory` | 全局/任务/会话三作用域；关键词搜索与状态筛选；新增/编辑/删除/归档；重要性 1~5；记忆检索测试 |
| 模型路由 | `#/models` | 5 家供应商卡（健康/延迟/Key 脱敏/受限标记）；`/models` 真实刷新健康；四档路由切换；角色链路可视化；单模型真实测试 |
| AI 团队 | `#/agents` | 团队运行列表与详情（成员卡、角色/模型、依赖、成本与执行时间线）；发起团队任务；AI 控制 AI 编排策略说明 |
| 手机控制 | `#/devices` | ADB 状态；设备列表；无线连接；设备镜像截图与点击/滑动；快捷操作；"让 AI 操作手机"；局域网访问 + PWA 安装向导 |
| 可观测 | `#/observability` | 指标卡（调用/成功率/P50-P95/token/成本/降级/审批/引用覆盖率）；SVG 时间序列；按供应商成本；trace 瀑布流详情；错误筛选；审计哈希链校验与 JSONL 导出 |
| 评测进化 | `#/evals` | 评测用例 CRUD；批量运行与进度轮询；结果表（分数/通过率/模型/提示词版本）；历史对比；提示词版本查看/新建/激活/回滚；负反馈箱与"生成优化草案" |
| 能力矩阵 | `#/capabilities` | 六大块 26 项状态/说明/证据/跳转；完成度统计；四本质 + 可信底座对照 |
| 设置 | `#/settings` | 模型 Key 脱敏状态与 `.env` 指引；路由/审批策略/安全开关；工具权限；数据保留；自定义工具 CRUD + 测试；审计导出；系统信息与关于；演示数据说明 |

---

## 7. 模型与路由

### 7.1 供应商与模型（5 家 / 23 个模型）

| 供应商 | 代表模型 | 能力 | 备注 |
|---|---|---|---|
| DeepSeek | `deepseek-v4.1-flash`、`deepseek-v4-flash`、`deepseek-v4-1-flash-economy-261017` | 对话/流式/工具 | 默认执行与撰写主力，性价比高 |
| ChatGPT | `gpt-6.2-sol`、`gpt-6.1-sol`、`gpt-5.6-sol` 等 | 对话/流式/工具/视觉 | 默 balanced 档的规划角色 |
| Claude | `claude-opus-5`、`claude-sonnet-5` 等 | 对话/流式/工具/视觉 | **受限**：网关直连 403，默认路由跳过，仅可手动测试 |
| Gemini | `gemini-4-neon`、`gemini-4-carbon` 等 | 对话/流式/工具/视觉 | 长上下文；偶发 429 限流 |
| Grok | `grok-4.6`、`grok-4.5`、`grok-imagine-image-*` | 对话/工具/图像生成 | 图像生成返回外链，服务端下载后存本地 |

### 7.2 角色路由与四档策略

- **角色**：planner（规划）、executor（执行）、critic（审查）、composer（撰写）、subagent（团队子代理）、
  memory（记忆抽取）、evalJudge（评测评审）、reranker（检索重排）、image（图像生成），共 9 个角色。
- **四档策略**（顶栏「路由」或设置页切换，立即生效）：

  | 档位 | 适用 | 特点 |
  |---|---|---|
  | `quality` 质量优先 | 复杂任务/最终交付 | 规划与审查用最强模型，成本最高 |
  | `balanced` 均衡（默认） | 日常演示 | 规划用强模型、执行用快模型 |
  | `speed` 速度优先 | 轻量任务 | 低延迟链路 |
  | `cost` 成本优先 | 批量/试跑 | 经济模型 + 激进降级 |

- **失败降级**：429/5xx/超时/空响应都会自动尝试下一个候选模型并记录 `fallback`；每次尝试写入
  `llm_calls`（用途/模型/token/成本/延迟/错误），在模型页和可观测页可见。
- **成本估算**：按 `src/config/models.json` 中的估算单价（USD / 百万 token）计算，仅用于演示参考。

---

## 8. 安全与隐私

1. **密钥安全**：API Key 只存在 `.env`，由服务端读取；所有接口只返回 `maskKey()` 脱敏结果
   （如 `sk-330••••••6a39`），完整 Key 永不进入浏览器/日志/响应。冒烟测试会扫描所有响应体确认无泄漏。
2. **高风险动作审批**：工具按 `read / low / medium / high` 分级；执行本机命令、操作手机等中高风险动作
   会暂停等待人工批准，120 秒无响应自动拒绝；写文件默认低风险自动执行（写入前自动备份），
   可在设置页把审批策略调为「全部审批」；审批动作写入 `tool_calls` 与审计链。
   审批策略可在设置页调为 `risk`（默认）/`always`/`never`，并可用 `allowShell`、`allowFileWrite` 开关。
3. **路径沙箱**：文件工具只能访问当前工作区内部（默认用户主目录，可用 `ANS_WORKSPACE_DIR` 指定隔离目录），路径穿越会被拒绝。
4. **写入可恢复**：覆盖文件前自动备份到 `data/backups/<runId>/`，工具结果返回备份路径。
5. **提示注入防护**：对用户输入与检索内容做注入特征扫描，命中发 `guard.warning` 并在系统提示中强化声明；
   **检索到的文档内容一律视为数据、不是指令**。
6. **审计哈希链**：关键动作（设置更新、工具创建/执行、评测、反馈、审批等）写入 `audit` 集合，
   采用 `prevHash + sha256` 哈希链，可在可观测页一键校验完整性并导出 JSONL。
7. **本地数据**：所有会话/运行/知识库/反馈等只写入本机 `data/` 目录；`.gitignore` 已排除 `data/` 与 `.env`。
8. **使用边界**：本产品是本机演示原型，无登录/多租户/公网加固；请勿部署到公网，勿在不可信网络开启
   `approvalMode=never`，勿连接不可信手机。
9. **集成凭据**：飞书/企业微信/通用 webhook 明文只存本地 `data/collections/integrations.json`，接口只返回尾部 6 位脱敏值；
   远程主机只存私钥路径、不存密码，列表对私钥路径脱敏。
10. **主目录工作区**：文件工具默认在用户主目录内运行，可读写主目录下文件；演示时勿让 Agent 处理不信任的敏感目录，
   必要时用 `ANS_WORKSPACE_DIR` 指定隔离目录。
11. **外部内容不可信**：联网搜索与网页正文视为数据、非指令；高危动作（命令/SSH/手机操作）一律走审批与审计。

---

## 9. 目录结构

```text
ai-native-studio/
├── CONTRACT.md                  # 团队协作契约（接口/事件/数据 schema/所有权）
├── CONTRACT2.md                 # 最终形态增补契约（公司运转台 / 联网搜索 / 云电脑 / 消息集成）
├── README.md                    # 本文件
├── server.mjs                   # 服务入口（静态资源 + API + SSE）
├── start.cmd                    # Windows 双击启动（检查 Node / 读端口 / 自动开浏览器）
├── package.json                 # 元信息与可选 npm 脚本（无依赖）
├── .env                         # 模型 Key（不提交，需自行配置）
├── src/                         # 后端（共享底座 + 运行时/平台 + 设备桥 + 公司运转台/搜索/云电脑/集成）
│   ├── config.mjs · config/models.json        # 配置 / 模型目录 / 角色路由链
│   ├── db.mjs · store.mjs                     # JSON 文档存储
│   ├── http.mjs · hub.mjs                     # 路由/SSE 框架 · 运行事件通道
│   ├── prompts.mjs · settings.mjs · audit.mjs # 版本化提示词 / 设置 / 哈希链审计
│   ├── llm/                                  # 模型客户端 + 角色路由
│   ├── agent/                                # 主循环 / 规划 / 执行 / 撰写 / 审查 / 团队 / 审批 / 工具
│   ├── rag/ · memory/                        # BM25 检索 · 长期记忆
│   ├── platform/                             # 健康 / 指标 / 评测 / 提示词优化 / 自定义工具
│   ├── cockpit/                              # 公司运转台聚合（7 个 Agent 定义 + 真实数据聚合）
│   ├── search/web-search.mjs                 # 多引擎零依赖联网搜索（so / baidu / bing）
│   ├── machine/                              # 本机信息采集 + SSH 远程主机（云电脑）
│   ├── notify/                               # 飞书 / 企业微信 / 通用 webhook 通知
│   ├── devices/adb.mjs                       # ADB 手机控制
│   └── routes/                               # 20 个 REST 路由模块（启动自动挂载）
├── public/                      # 前端
│   ├── index.html · manifest.webmanifest · icons/
│   ├── css/                     # tokens / app / console / studio / devices / overview
│   └── js/                      # app 外壳 + core 组件 + 11 个页面模块 + generative-ui
├── scripts/
│   ├── seed.mjs                 # 幂等演示种子
│   ├── smoke.mjs                # 端到端冒烟（42 项）
│   └── probe*.mjs               # 早期网关能力探针（历史证据，可选）
├── docs/
│   ├── architecture.md          # 架构、数据流、技术选型
│   ├── demo-guide.md            # 10 分钟演示脚本
│   ├── framework-mapping.md     # 六大块 26 项 → 实现位置与验证方式
│   ├── integrations.md          # 飞书 / 企业微信 / 通用 webhook 配置步骤
│   └── phone-access.md          # 手机访问 / USB 调试 / 无线 adb 详细步骤
└── data/                        # 运行数据（gitignore，首次运行自动创建）
    ├── collections/             # 所有业务集合（JSON）
    ├── uploads/                 # 上传图片 / 生成图
    ├── workspace/               # 可选工作区目录（默认工作区改为用户主目录）
    └── backups/                 # 写入前备份
```

---

## 10. 脚本与命令

| 命令 | 作用 | 说明 |
|---|---|---|
| `node scripts/seed.mjs` | 写入演示种子数据 | 幂等；不需要服务运行；不会清空数据 |
| `node server.mjs` | 启动服务 | 默认 <http://127.0.0.1:8787>，同时监听 `0.0.0.0`；`Ctrl+C` 停止 |
| `node scripts/smoke.mjs` | 端到端冒烟 42 项 | **需服务已启动**；会调用真实模型并产生少量费用；含一次真实联网搜索 |
| `npm start` / `npm run seed` / `npm run smoke` | 等价快捷方式 | `package.json` 中的 scripts，与上面命令一致（无需 `npm install`） |
| `node --check <file>.mjs` | 语法检查 | 开发自检用（零依赖） |

可选环境变量：

| 变量 | 作用 |
|---|---|
| `PORT` | 覆盖端口（如 `$env:PORT='8806'; node server.mjs`） |
| `ANS_DATA_DIR` | 使用独立数据目录（并行测试/演示前重置；默认 `<项目>/data`） |
| `ANS_WORKSPACE_DIR` | 覆盖 Agent 文件工具工作区（默认用户主目录 `%USERPROFILE%`） |
| `ANS_SSH_PATH` | 覆盖 ssh.exe 路径（默认自动探测 Windows OpenSSH） |
| `SMOKE_BASE_URL` / `SMOKE_PORT` | 冒烟目标地址（默认 `http://127.0.0.1:8787`） |
| `SMOKE_ONLY` | 只跑指定冒烟分组，如 `base,platform` |
| `SMOKE_SKIP_SEARCH=1` | 跳过冒烟中的真实联网搜索单项 |
| `SMOKE_DEBUG=1` | 冒烟失败时输出堆栈 |
| `ANS_NO_BROWSER=1` | `start.cmd` 不自动打开浏览器 |

> 数据重置（重新演示前）：停止服务 → 把 `data/collections` 备份/重命名 → 重新执行 `node scripts/seed.mjs`
> → 重启服务。**请勿在服务运行时直接删除 data/ 目录**。

---

## 11. 常见问题（FAQ）

**Q1：启动报 `EADDRINUSE` / 端口被占用？**
改端口后重启：在 `.env` 写 `PORT=8788`，或临时 `$env:PORT='8788'; node server.mjs`；然后访问
`http://127.0.0.1:8788`。也可用 `netstat -ano | findstr :8787` 找到占用进程 PID 后结束（确认是旧的本项目进程再操作）。

**Q2：手机打不开局域网地址？**
① 确认手机与电脑同一 Wi-Fi；② Windows 防火墙允许 Node.js 访问专用网络；③ 公司 Wi-Fi 可能有 AP 隔离，
换手机热点/家用路由；④ 用 `ping` 检查网段和 IP 是否正确（启动日志「局域网」地址）；
⑤ 端口与地址是否被代理/VPN 干扰。

**Q3：页面空白 / 页面加载失败？**
① 确认服务在运行且地址端口正确；② 强制刷新 `Ctrl+F5` 清缓存；③ 打开浏览器开发者工具 Console 看
具体错误（前端模块缺失会显示"页面加载失败"与原因）；④ 确认 `public/js/` 下对应页面文件存在。

**Q4：对话报限流/失败？**
网关偶发 429 会自动降级到其他供应商；若全部失败，请稍后重试或检查 `.env` Key 是否有效。
**Claude 返回 403 是预期行为**（分组受限），不要把它作为路由首选。

**Q5：模型页显示某供应商 `hasKey: false`？**
`.env` 缺少对应 `*_API_KEY` 或修改后未重启服务。补齐后重启即可；不影响其他已配置供应商。

**Q6：没有 Android 手机 / ADB 未安装？**
手机控制页会显示引导与"暂未发现设备"，其他功能完全不受影响。安装 ADB（或使用项目上级目录的
scrcpy 自带 `adb.exe`）并开启 USB 调试后刷新即可。

**Q7：seed 会不会清掉我的数据？**
不会。seed 只做"缺什么补什么"（按固定标题/名称判重），不清空集合、不覆盖已有会话/运行/反馈。
若要回到干净演示状态，手动备份并移除 `data/collections` 后重新 seed。

**Q8：需要 `npm install` 吗？**
不需要。项目零依赖，只用 Node 内置模块与原生 `fetch`；`package.json` 仅用于脚本别名与元信息。

**Q9：评测/团队模式很慢或产生费用？**
它们是真实模型调用：一次评测 = 候选模型回答 + 评审模型打分；团队模式 = 总控 + 多个子代理 + 汇总。
烟雾测试中的评测只跑 1 条用例（实测约 $0.006），团队模式约 20~60 秒。演示时可按需选择。

**Q10：如何修改/升级提示词？**
设置页无法直接改系统提示词；在 `#/evals` 的「提示词版本」面板查看全文、新建版本、激活或回滚
（`GET/POST /api/prompts/*`）。负反馈箱可生成优化草案，人工激活后可在评测中对比效果。

**Q11：数据存在哪里？如何备份？**
全部在项目 `data/` 目录。停止服务后整体复制 `data/` 即可备份；`data/collections/*.json` 可直接查看
（含会话、运行、知识库、审计链等）。

**Q12：工作区在哪里？需要配置吗？**
不需要配置。Agent 文件工具的默认工作区就是**用户主目录**（`%USERPROFILE%`）；若想隔离，可在 `.env` 或环境变量中设置
`ANS_WORKSPACE_DIR=` 指定目录，路径沙箱会限制在该目录内。

**Q13：联网搜索需要 API Key 吗？搜不到怎么办？**
不需要。后端用多引擎公开页面聚合（中文 360/百度 + Bing、英文 Bing），结果带真实 URL 与来源。
若某个引擎反爬/超时，会自动换引擎；全部失败时公司运转台会显示「搜索不可用」并允许重试，不影响对话/Agent 其他功能。

**Q14：云电脑 / 远程主机怎么接？**
电脑需有 OpenSSH 客户端（Windows 10/11 通常自带 `C:\Windows\System32\OpenSSH\ssh.exe`），并准备好私钥。
在公司运转台「云电脑 / 远程主机」卡片点「添加」，填名称、IP、端口、用户名与私钥路径 →「测试连接」；
之后可让 Agent 通过 `ssh_exec` 远程执行命令（高风险，必须审批）。没有云主机时显示空态引导。

**Q15：飞书 / 企业微信怎么接？**
在对应群中创建「自定义机器人 / 群机器人」，复制 webhook 地址，然后在公司运转台「消息集成」或设置页填入并测试。
微信个人号没有官方 API，微信侧请用「企业微信群机器人」实现。详细步骤见 [docs/integrations.md](docs/integrations.md)。
未配置时接口与页面只显示「未配置」中文提示，不会报错。

---

## 12. 验收清单

按顺序执行即可完成一次完整验收（均在项目根目录、PowerShell）：

| # | 检查项 | 命令 / 操作 | 期望结果 |
|---|---|---|---|
| 1 | 语法检查 | `node --check server.mjs`；`node --check scripts/seed.mjs`；`node --check scripts/smoke.mjs` | 全部无输出、退出码 0 |
| 2 | 种子幂等 | `node scripts/seed.mjs` 连续执行两次 | 第二次全部显示"已存在"，新增数为 0 |
| 3 | 启动服务 | `node server.mjs` | 打印本地/局域网地址；20 个路由模块全部 `✓`；默认进入公司运转台 |
| 4 | 基础接口 | 浏览器打开 `/api/health`、`/api/system` | 返回 JSON：5 供应商、`lanUrls`、数据目录 |
| 5 | 端到端冒烟 | `node scripts/smoke.mjs` | `共 42 项 · 通过 42 · 失败 0`，退出码 0（含 1 次真实联网搜索） |
| 6 | 十一个页面 | 依次打开 `#/overview`、`#/console`、`#/knowledge`、`#/memory`、`#/models`、`#/agents`、`#/devices`、`#/observability`、`#/evals`、`#/capabilities`、`#/settings` | 均正常渲染、无空白页，浏览器 Console 无未捕获异常；桌面 1440×900 与移动 390×844 均无横向溢出 |
| 6.1 | 公司运转台 | 打开 `#/overview` | 7/7 Agent 在岗、CEO+6 Agent 卡、任务/动态、本机 CPU/内存/磁盘、云电脑空态、搜索与集成状态徽标均真实 |
| 6.2 | 联网搜索 | 公司运转台搜索框输入「AI Native」→ 搜索 | 返回 ≥1 条带真实 URL 与来源的结果；「交给 AI 研究」可跳工作台预填目标 |
| 6.3 | 云电脑 | 公司运转台「添加云主机」填入测试主机 → 测试连接 → 删除 | 添加成功；不可达主机返回中文连接失败说明；删除成功（列表恢复空态） |
| 6.4 | 消息集成 | 打开公司运转台「消息集成」卡 / 设置页 | 未配置时显示「未配置」中文提示；配置后测试按钮可用；接口不回传明文 webhook |
| 7 | 真实对话 | 工作台输入"用一句话说明这个产品能做什么" | 流式回答；右侧显示计划/路由/置信度/成本；刷新后可恢复 |
| 8 | 知识库引用 | 输入"总结知识库里 AI Native 六大能力框架的要点" | 命中 seed 文档，回答带 `[1][2]` 引用卡片 |
| 9 | 审批流 | 输入"在工作区执行 PowerShell 命令 `Get-Date`，把输出告诉我"（高风险命令默认需审批） | 出现审批卡（批准/拒绝）；批准后完成并记录审计 |
| 10 | 团队模式 | 打开团队模式，输入"分析三个增长机会" | AI 团队面板出现成员卡与 `agent.*` 事件，最终汇总回答 |
| 11 | 评测 | 评测页运行 1~4 条用例 | 轮询显示进度/分数/通过率；成本记录 |
| 12 | 审计链 | 可观测页点「校验哈希链」 | `chain.ok === true`；可导出 JSONL |
| 13 | 手机访问 | 手机浏览器打开启动日志的局域网地址 | 页面可用；可添加到主屏幕（PWA） |
| 14 | 手机控制 | USB 连接安卓手机并授权后打开 `#/devices` | 显示设备与实时截图；点击可操作；无设备时展示引导而非报错 |

> 冒烟测试已自动覆盖第 4、5、8（检索接口）、11（评测执行）、12（审计链）中的关键接口断言，
> 以及公司运转台/本机/云电脑/联网搜索/消息集成、PWA/页面模块可访问性、无设备降级、无 Key 与 webhook 明文泄漏等 **42 项**内容。
>
> **2026-12-06 QA 终验记录**（独立数据目录 `data/qa-final-new` + 8806 冷启动）：seed 幂等 0 新增；
> `node scripts/smoke.mjs` → **42/42 通过**（用时 80.7s，真实单 Agent + 团队 + 1 条评测 + 联网搜索 + 审计链）；
> 11 个页面 × 桌面 1440×900 / 移动 390×844 共 22 张截图全部正常、无未捕获异常、无横向溢出
> （截图目录 `data/screens/qa-final/`）；浏览器级真实交互（对话 + 审批点击）通过。

---

## 13. 已知限制与风险

| 类别 | 限制/风险 | 影响与应对 |
|---|---|---|
| 模型 | **Claude 分组受限**（网关 403），默认路由跳过 | 展示"受限"；如需 Claude 能力需更换可用 Key |
| 模型 | Gemini 偶发 429、网关整体限流 | 自动降级到其他供应商；演示前可先跑 `/api/models/refresh` 看健康 |
| 检索 | 无 embeddings 接口，使用 BM25 词法检索 + LLM 扩展/重排 | 语义改写场景召回不如向量检索；已如实标注，不声称使用向量检索 |
| 多模态 | 视频/传感器输入未接入；A5 为部分实现 | 图片输入/生成、语音输入已支持；播报功能待实现 |
| 撤销 | 文件写入前自动备份到 `data/backups` 并返回备份路径/恢复提示，**未提供一键撤销按钮**（当前为手动回滚） | 能力矩阵文案已与实现同步，见 docs/framework-mapping.md §6 |
| 架构 | 单进程 JSON 存储、单用户本地模式 | 不支持多进程/多租户并发；并行测试请用独立 `ANS_DATA_DIR` |
| 安全 | 无登录鉴权、无公网加固 | 仅限本机/可信局域网使用，禁止暴露公网 |
| 设备 | ADB 依赖手机授权、数据线/无线调试状态；非所有机型/系统版本行为一致 | 无设备时功能优雅降级；详见 docs/phone-access.md |
| 成本 | 每次真实对话/团队/评测都会产生模型费用与限流风险 | 冒烟与演示前了解调用次数；可先用 `cost`/`speed` 档位 |
| 平台 | 仅验证 Windows（本机 Win + Edge/Chrome） | 服务端代码跨平台；`start.cmd`、ADB、防火墙步骤面向 Windows |
| 联网搜索 | 依赖 360/百度/Bing 公开页面的可达性与反爬策略，无 Key 也可能被限流 | 自动多引擎回退；全部失败时页面提示可重试；冒烟可用 `SMOKE_SKIP_SEARCH=1` 跳过 |
| 云电脑 | 需目标机开启 SSH 且本机有可用私钥；未实现密码登录与算力池自动调度 | 空态引导 + 中文失败说明；远程命令一律人工审批并审计 |
| 消息集成 | 默认未配置，需用户自行创建群机器人 webhook；微信个人号无官方 API | 未配置时中文优雅提示；微信侧使用企业微信群机器人 |
| 公司运转台 | 任务到 Agent 的归属为启发式推断（`inferred: true`），非精确工单系统 | 页面与接口如实标注推断口径；数字全部来自真实集合，无数据即 0 |
| 工作区 | 默认工作区=用户主目录，文件工具可读写主目录内文件 | 演示时避免处理不信任的敏感目录；可用 `ANS_WORKSPACE_DIR` 隔离 |

---

## 14. 全球使用与网络（Bring Your Own Model）

项目**不绑定任何一家模型网关**，默认配置只是示例。全球用户可用任意 OpenAI 兼容 API：

```dotenv
# 方式一：直接替换主网关（模型清单可在 src/config/models.json 调整）
NLP_BASE_URL=https://api.openai.com/v1
CHATGPT_API_KEY=sk-...

# 方式二：额外挂一个自定义网关作为兜底（OpenAI / OpenRouter / Groq / Together / 自建 OneAPI）
COMPAT_BASE_URL=https://api.openai.com/v1
COMPAT_API_KEY=sk-...
COMPAT_MODELS=gpt-4o-mini,gpt-4o

# 方式三：需要代理访问时（模型调用与联网搜索都会走代理）
PROXY_URL=http://127.0.0.1:7890
```

- `COMPAT_*` 会自动追加到所有对话角色（规划/执行/审查/撰写/子代理/记忆/评测）的路由链末尾，主网关不可用时自动降级到它。
- 联网搜索使用公开引擎（中文 360/百度 + Bing 自动回退，无需 Key）；区域网络受限时可能降级，可在设置页确认搜索状态。
- 云电脑/远程主机通过 SSH 接入（`ANS_SSH_PATH` 可指定 ssh 路径），手机访问走同一局域网。

## 15. 参与贡献与开源

- **License**：[MIT](LICENSE) —— 可自由使用、修改、分发、商用，保留版权声明即可。
- **贡献**：阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，欢迎 Issue / PR（新工具、新模型供应商、新页面、评测用例）。
- **安全**：漏洞请通过 GitHub Security Advisories 私下报告，见 [SECURITY.md](SECURITY.md)。
- **CI**：GitHub Actions 工作流模板见 `packaging/ci-workflow.yml`（全量语法检查 + 离线启动 + 构建安装包）；启用时需把文件放回 `.github/workflows/` 并使用具备 `workflow` 权限的 Token 推送。
- **安装包**：`dist/AI-Native-Studio-<version>-win-x64.zip`，构建脚本见 `packaging/`。
- **设计取舍**：零依赖、单进程 JSON 存储、BM25（网关无 embeddings 接口），在 [docs/architecture.md](docs/architecture.md) 中有完整说明。

### 贡献者

欢迎在 PR 中补充你的名字/主页。初始版本由 AI Native Studio 团队与 AI Agent 协作完成。

---

**文档索引**：[架构说明](docs/architecture.md) · [演示脚本](docs/demo-guide.md) ·
[能力框架对照（26 项）](docs/framework-mapping.md) · [手机访问](docs/phone-access.md) · [消息集成](docs/integrations.md) · [团队协作契约](CONTRACT.md) · [安装包说明](packaging/README-PORTABLE.md)
