# AI Native Studio 架构说明

> 版本 v1.0.0 · 2026-12-06 · 维护：T6 QA（随代码演进同步更新）
> 相关文档：[README](../README.md) · [演示脚本](./demo-guide.md) · [能力框架对照](./framework-mapping.md) · [手机访问](./phone-access.md) · [消息集成](./integrations.md)

## 1. 设计目标与约束

AI Native Studio 是一个**本地运行、零 npm 依赖、多模型编排**的 AI Native 产品原型。设计目标：

1. **意图驱动**：用户只输入目标，系统完成「理解 → 规划 → 检索 → 工具执行 → 审查 → 撰写 → 沉淀」。
2. **模型即逻辑单元**：5 家模型供应商统一接入，按角色（规划/执行/审查/撰写/子代理/记忆/评测/重排/图像）配置路由链，失败自动降级。
3. **可信可控**：高风险动作人工审批、引用可溯源、审计哈希链、密钥永不回传浏览器。
4. **可观测、可进化**：运行/模型/工具/审批全链路留痕，评测与提示词版本管理形成数据飞轮。
5. **手机可用**：绑定 `0.0.0.0`，同一 Wi-Fi 下手机浏览器直接访问（PWA 可添加到主屏幕），并可通过 ADB 控制安卓手机。
6. **公司运转台（最终形态）**：7 个 Agent 的组织视图 + 本机/云电脑算力 + 多引擎联网搜索 + 飞书/企业微信消息集成，一屏掌握公司运转；工作区默认用户主目录，开箱即用。

硬约束：Node.js 22+（本机 v26）、后端只用 `node:` 内置模块 + 原生 `fetch`、前端原生 ES Modules + 手写 CSS、
无框架/无构建/无 CDN/无 `npm install`、数据仅保存在本机 `data/` 目录；Agent 工作区默认是用户主目录（无需配置）。

## 2. 整体架构

### 2.1 分层架构图（Mermaid）

```mermaid
graph TB
  subgraph Browser["浏览器（桌面 / 手机）"]
    UI["public/index.html + app.js 外壳<br/>11 个页面模块（ES Modules）"]
    SSE["SSE 客户端（事件回放 / 断线重连）"]
  end

  subgraph Server["Node.js 单进程服务（server.mjs，默认 :8787，绑定 0.0.0.0）"]
    STATIC["静态资源服务 + SPA 回退"]
    API["API 路由层 src/http.mjs<br/>20 个路由模块 src/routes/*"]
    subgraph Runtime["Agent 运行时（T1）"]
      LOOP["loop.mjs 主循环<br/>plan → retrieve → execute → verify → compose"]
      PLANNER["planner.mjs"]
      EXEC["executor.mjs + tools/（builtin / custom / phone / extended）"]
      TEAM["team.mjs AI 控制 AI"]
      APPR["approvals.mjs 审批"]
      GUARD["guardrails.mjs 护栏"]
      RAG["rag/（chunker / bm25 / index）"]
      MEM["memory/（index / extractor）"]
      ROUTER["llm/router.mjs 角色路由 + 降级"]
    end
    subgraph Platform["平台层（T2）"]
      HEALTH["provider-health.mjs"]
      METRICS["metrics.mjs"]
      EVALS["evals.mjs 评测引擎"]
      OPT["prompt-optimizer.mjs"]
      TOOLS["custom-tools.mjs"]
    end
    subgraph Ops["公司运转台与集成（T7 / T8）"]
      COCKPIT["cockpit/ 聚合（7 Agent 组织视图）"]
      SEARCH["search/ 多引擎联网搜索"]
      MACHINE["machine/ 本机采集 + SSH 云电脑"]
      NOTIFY["notify/ 飞书 · 企业微信通知"]
    end
    subgraph Foundation["共享底座（Lead）"]
      CFG["config.mjs + config/models.json"]
      DB["db.mjs + store.mjs（JSON 文档存储）"]
      HUB["hub.mjs 运行事件通道"]
      PROMPT["prompts.mjs 版本化提示词"]
      AUDIT["audit.mjs 哈希链审计"]
      SET["settings.mjs"]
      LLM["llm/client.mjs"]
    end
    DEV["devices/adb.mjs 手机控制（T5）"]
  end

  subgraph External["外部依赖"]
    GATEWAY["gateway 模型网关<br/>OpenAI 兼容 · 5 组 Key"]
    ADB["adb.exe → Android 手机"]
    WEB["360 / 百度 / Bing 公开网页"]
    SSHOST["SSH 云主机 / 云电脑"]
    HOOK["飞书 / 企业微信群机器人 Webhook"]
  end

  DATA[("data/ 目录<br/>collections/*.json · uploads · backups")]

  UI -->|HTTP JSON| STATIC
  SSE -->|GET /api/runs/:id/events| API
  STATIC --> API
  API --> LOOP
  API --> EVALS
  API --> TOOLS
  API --> COCKPIT
  API --> SEARCH
  API --> MACHINE
  API --> NOTIFY
  HUB --> SSE
  HUB --> NOTIFY
  LOOP --> PLANNER
  LOOP --> RAG
  LOOP --> MEM
  LOOP --> EXEC
  LOOP --> TEAM
  LOOP --> APPR
  LOOP --> GUARD
  LOOP --> ROUTER
  LOOP --> HUB
  LOOP --> DB
  LOOP --> PROMPT
  LOOP --> SET
  LOOP --> AUDIT
  EXEC --> DEV
  EXEC --> SEARCH
  EXEC --> MACHINE
  EVALS --> ROUTER
  EVALS --> DB
  ROUTER --> LLM
  ROUTER --> CFG
  COCKPIT --> DB
  COCKPIT --> MACHINE
  COCKPIT --> SEARCH
  COCKPIT --> NOTIFY
  SEARCH --> WEB
  MACHINE --> SSHOST
  NOTIFY --> HOOK
  HEALTH --> GATEWAY
  LLM --> GATEWAY
  DEV --> ADB
  DB --> DATA
```

### 2.2 ASCII 架构图（无 Mermaid 渲染时查看）

```text
┌──────────────────────────────── 浏览器（桌面 / 手机） ────────────────────────────────┐
│  index.html + app.js（hash 路由 / 懒加载 / 顶栏状态）；默认首页 #/overview 公司运转台     │
│  overview / console / knowledge / memory / models / agents / devices /                  │
│  observability / evals / capabilities / settings（11 个页面模块）· core.js · SSE 客户端  │
└───────────────────────────────┬───────────────────────────────────────────────────────┘
                    HTTP JSON / SSE（同源，无跨域）
┌───────────────────────────────▼───────────────────────────────────────────────────────┐
│ server.mjs（单进程，0.0.0.0:8787，静态资源 + API + SSE + /uploads 静态回读）            │
│  src/http.mjs 极简路由（20 个 routes 模块，启动自动挂载；缺失不阻断；启动后初始化通知）  │
│                                                                                       │
│  ┌── Agent 运行时（T1） ──────────────┐  ┌── 平台层（T2） ───────────────────────┐    │
│  │ loop.mjs 主循环                    │  │ provider-health.mjs 健康检查缓存      │    │
│  │ planner / executor / composer      │  │ metrics.mjs 指标聚合（P50/P95/序列）  │    │
│  │ verifier / guardrails / approvals  │  │ evals.mjs 评测（关键词+LLM 评审）     │    │
│  │ team.mjs（AI 控制 AI，≤4 子代理）  │  │ prompt-optimizer.mjs 优化草案         │    │
│  │ rag/（切块 + BM25 + 查询扩展/重排）│  │ custom-tools.mjs 自定义 HTTP/命令工具 │    │
│  │ memory/（抽取 / 召回 / 注入）      │  └───────────────────────────────────────┘    │
│  │ tools/（builtin / custom / phone   │  ┌── 公司运转台与集成（T7 / T8） ────────┐    │
│  │        / extended：搜索/SSH/通知） │  │ cockpit/  7 Agent 组织视图聚合        │    │
│  │ llm/router.mjs 角色路由 + 失败降级 │  │ search/   多引擎联网搜索（so/baidu/bing）│  │
│  └────────────────────────────────────┘  │ machine/  本机采集 + SSH 云电脑       │    │
│  ┌── 共享底座（Lead） ─────────────────┐  │ notify/   飞书/企业微信/通用 webhook   │    │
│  │ config + models.json · db/store     │  └───────────────────────────────────────┘    │
│  │ hub(事件通道+全局监听) · prompts    │  ┌── 设备桥（T5） ──────────────────────┐    │
│  │ audit(哈希链) · settings · llm/client│ │ devices/adb.mjs（截图/点击/输入…）    │    │
│  └─────────────────────────────────────┘  └───────────────────────────────────────┘    │
└───────────┬──────────────────┬───────────────────┬──────────────────┬─────────────────┘
            │                  │                   │                  │
   ┌────────▼────────┐ ┌───────▼────────┐ ┌────────▼────────┐ ┌───────▼──────────┐
   │ gateway 模型网关  │ │ data/ 数据目录 │ │ 联网搜索公开网页 │ │ 飞书/企业微信Hook │
   │ OpenAI 兼容 API │ │ collections/…  │ │ 360/百度/Bing    │ │ 群机器人 Webhook  │
   └─────────────────┘ └────────────────┘ └─────────────────┘ └──────────────────┘
            ┌──────────────────────────────┐
            │ SSH 云主机 / 云电脑（可选）  │
            └──────────────────────────────┘
```

## 3. 进程模型与请求路径

单进程 Node.js 服务，启动流程（`server.mjs`）：

1. 加载 `.env` 与配置（`src/config.mjs`）→ 创建 `data/` 子目录。
2. 打开 JSON 文档存储单例（`src/db.mjs` → `src/store.mjs`）。
3. 逐个 `import('./src/routes/<name>.mjs')`（共 **20 个**，含 search / notify / machine / cockpit / integrations）并调用 `register(api)`；**路由缺失/加载失败只记录日志，不阻断启动**（并行开发容错）。
   随后初始化通知订阅（`initNotifications()` 订阅 hub 全局运行事件；未配置渠道时静默降级）。
4. 注册基础接口：`GET /api/health`、`GET /api/system`。
5. 启动 HTTP 服务并打印本地/局域网地址、模型 Key 状态、路由模块加载报告。

请求路径：

| 路径前缀 | 处理逻辑 |
|---|---|
| `/api/*` | `api.handle(req,res)`：按「方法 + 分段路由」匹配（支持 `:param`），JSON 请求体（上限 64MB，支持图片 base64），处理器返回对象即 JSON 200 / `{__status}` 自定义状态码 / `undefined` 表示已自行响应（SSE、二进制） |
| `/uploads/*` | 直接回读 `data/uploads/` 下的文件（安全 join 防穿越），用于上传图片与生成图 |
| 其他 GET/HEAD | 静态资源（`public/`）；路径无扩展名时回退 `index.html`（hash 路由通常用不到）；非 GET 返回 405 |

**SSE**：路由处理器调用 `ctx.sse()` 获取 `{send(event,data), close(), closed}`；`src/http.mjs` 的 `openSse()`
写入 `Content-Type: text/event-stream` 并每 15s 发送 ping 注释保活。

## 4. 模块职责

| 层 | 模块 | 职责 |
|---|---|---|
| 共享底座 | `src/config.mjs`、`src/config/models.json` | 环境变量/路径/模型目录（5 供应商 23 模型 9 角色 4 档位）、角色路由链、成本估算、能力判定、Key 脱敏 |
| 共享底座 | `src/db.mjs`、`src/store.mjs` | JSON 文档存储单例；每个 collection 一个 `data/collections/<name>.json`；写入防抖 40ms + 临时文件原子 rename；`insert/update/remove/find/replaceAll/clear` |
| 共享底座 | `src/http.mjs` | 极简路由 / JSON / SSE 框架 |
| 共享底座 | `src/hub.mjs` | 运行事件通道：`createRunChannel(runId)`（emit / 事件数组 / subscribe / close）、`getRunChannel()`；SSE 回放的数据来源 |
| 共享底座 | `src/prompts.mjs` | 14 个版本化提示词（系统主控/规划/执行/撰写/审查/团队/记忆/优化/标题/检索扩展/重排/评测/设备），首次访问懒加载默认 v1 |
| 共享底座 | `src/audit.mjs` | 哈希链审计：`prevHash + sha256(stableStringify(record))`，支持整链校验与导出 |
| 共享底座 | `src/settings.mjs` | 应用设置单例（路由档位/审批模式/安全开关/保留期…），`needsApproval(risk)` |
| 共享底座 | `src/llm/client.mjs` | OpenAI 兼容 `chat` / `streamText` / `listModels` / `generateImage`；超时与错误分类（不重试，重试/降级在 router） |
| 运行时 T1 | `src/llm/router.mjs` | `runRoleChat` / `runRoleStream`：角色链逐候选尝试、跳过受限模型、降级、记录 `llm_calls`、发 `route` 事件 |
| 运行时 T1 | `src/agent/loop.mjs` | 单次运行主循环与全部 SSE 事件编排；保存 message/run/trace |
| 运行时 T1 | `src/agent/planner.mjs`、`executor.mjs`、`composer.mjs`、`verifier.mjs` | 规划、步骤执行（LLM + 工具循环）、流式撰写（解析 `ui`/`meta` 块）、证据审查 |
| 运行时 T1 | `src/agent/team.mjs` | AI 控制 AI：总控拆解 → 子代理（≤4，depth≤2，依赖编排）→ 独立审查 → 汇总 |
| 运行时 T1 | `src/agent/approvals.mjs` | 审批 pending map、`approval.required/resolved` 事件、120s 超时自动拒绝、写 tool_calls/审计 |
| 运行时 T1 | `src/agent/guardrails.mjs` | 提示注入扫描、密钥脱敏、输出净化、工作区路径沙箱 |
| 运行时 T1 | `src/agent/tools/*` | 工具注册表（内置/自定义/手机三类）、OpenAI tools 格式转换、风险与审批判定、执行 |
| 运行时 T1 | `src/rag/*` | 切块、中文分词、BM25 内存索引（启动重建）、查询扩展/重排、引用 |
| 运行时 T1 | `src/memory/*` | 记忆抽取（autoMemory）、召回（global/task/session）、prompt 注入格式 |
| 平台 T2 | `src/platform/*` | 供应商健康（10 分钟缓存）、指标（P50/P95/按小时序列/成本）、评测引擎、提示词优化草案、自定义工具 CRUD+执行 |
| 设备 T5 | `src/devices/adb.mjs` | ADB 路径探测（`ANS_ADB_PATH` → 项目相对 scrcpy → PATH → 常见 SDK）、设备列表、截图、点击/滑动/输入/按键/打开应用/无线连接；`execFile` 参数数组防注入 |
| 前端 T3/T4/T5 | `public/js/*`、`public/css/*` | `app.js` hash 路由与外壳；`core.js` 共享组件/API/SSE/Markdown；11 个页面模块；四套页面样式 |
| 公司运转台 T7 | `src/cockpit/**`（`agents.data.mjs` 7 个 Agent 定义、`cockpit.mjs` 聚合）、`src/routes/cockpit.mjs` | 聚合公司运转台数据：company / system / integrations / ceo / agents / edges / tasks / timeline / stats；所有数字来自真实集合，任务归属标注 `inferred` |
| 联网搜索 T7 | `src/search/web-search.mjs`、`src/routes/search.mjs` | 多引擎公开页面聚合（中文 360/百度 + Bing、英文 Bing），结果质量排序与噪声降权、5 分钟缓存、网页正文抓取；零 API Key |
| 本机/云电脑 T7 | `src/machine/local.mjs`、`src/machine/ssh.mjs`、`src/routes/machine.mjs` | 本机 CPU/内存/磁盘/进程/ADB 采集（PS CIM + os 降级、5s 缓存）；远程主机 CRUD、SSH 连通性测试与远程执行（高风险，审批+审计），只存私钥路径不存密码 |
| 消息集成 T7 | `src/notify/notify.mjs`、`src/routes/integrations.mjs`、`src/routes/notify.mjs` | 飞书 / 企业微信 / 通用 webhook 的脱敏配置、渠道测试、全渠道测试；订阅 hub 的 run.done/run.error/approval.required 自动推送 |
| 公司运转台前端 T8 | `public/js/overview.js`、`public/css/overview.css` | 默认首页 `#/overview`：组织视图 / 任务动态 / 本机 / 云电脑 / 联网搜索 / 消息集成；30s 轮询、三态与单卡失败降级 |
| 质量 T6 | `scripts/seed.mjs`、`scripts/smoke.mjs`、`start.cmd`、`docs/` | 幂等种子、42 项端到端冒烟（含真实联网搜索）、双击启动、中文文档与验收 |

## 5. 数据模型与持久化

数据目录默认 `data/`（可用 `ANS_DATA_DIR` 覆盖）：

```text
data/
├── collections/            # 每个集合一个 JSON：{version, name, updatedAt, docs:[...]}
│   ├── sessions.json       # 会话
│   ├── runs.json           # 运行（计划/团队/路由/用量/状态）
│   ├── messages.json       # 消息（user/assistant，含引用/UI/反馈/用量）
│   ├── traces.json         # 全链路轨迹
│   ├── llm_calls.json      # 每次模型调用（含 purpose/降级记录/成本）
│   ├── tool_calls.json     # 工具调用（风险/审批/结果摘要）
│   ├── audit.json          # 哈希链审计
│   ├── kb_collections.json / kb_documents.json / kb_chunks.json   # 知识库
│   ├── memories.json       # 长期记忆
│   ├── eval_cases.json / eval_runs.json    # 评测
│   ├── feedback.json       # 反馈
│   ├── prompts.json        # 提示词及历史版本
│   ├── settings.json       # 应用设置（单文档 id=app）
│   ├── custom_tools.json   # 自定义工具
│   ├── remote_hosts.json   # 云电脑/远程主机（仅存私钥路径，列表脱敏）
│   ├── integrations.json   # 飞书/企业微信/通用 webhook 明文配置（读写接口只返回脱敏值）
│   ├── uploads.json        # 上传元数据（文件在 data/uploads/）
│   └── system_events.json  # 预留事件集合
├── uploads/                # 上传图片/生成图（HTTP /uploads/xxx 可回读）
├── workspace/              # 可选工作区目录（默认工作区 = 用户主目录，可用 ANS_WORKSPACE_DIR 覆盖）
└── backups/                # 文件写入前备份（按 runId 分目录）
```

写入通过 `src/db.mjs` 的 collection 方法统一完成：防抖落盘、原子替换、进程内单例保证一致性。
**单进程假设**：不要对同一 `data/` 目录同时启动多个服务进程（会互相覆盖），QA 冒烟与并行开发使用独立
`ANS_DATA_DIR`。

## 6. 核心数据流

### 6.1 一次对话运行（单 Agent）

```mermaid
sequenceDiagram
  participant B as 浏览器 console.js
  participant S as server.mjs / routes/chat
  participant L as agent/loop.mjs
  participant R as llm/router.mjs
  participant T as tools/executor
  participant D as data/（store）

  B->>S: POST /api/chat {message, sessionId?, mode?, profile?}
  S->>D: 写 user message + run(status=running)
  S-->>B: {runId, sessionId}（立即返回）
  B->>S: GET /api/runs/:id/events（SSE）
  S-->>B: 回放已有事件 + 订阅后续事件
  L->>R: 规划（role=planner）
  R-->>L: plan + route 事件 + llm_calls
  L-->>B: status(planning) / plan
  opt 需要检索
    L->>L: 查询扩展 → BM25 →（可选）LLM 重排
    L-->>B: status(retrieving) / citations
  end
  loop 逐步执行（≤ maxToolRounds）
    L->>T: LLM + 工具调用（read 自动；medium/high 触发审批）
    T-->>L: 工具结果 / 审批结果
    L-->>B: step.started / tool.call / tool.result / step.done
  end
  L->>R: 审查（critic）
  L-->>B: status(verifying)
  L->>R: 流式撰写（composer）
  R-->>B: message.delta（流式 token）
  L->>D: 保存 assistant message（引用/置信度/用量）+ run(done) + trace + tool_calls
  L-->>B: message.done / run.done
  Note over B,S: 断线重连收到完整回放（按 seq 去重）；服务重启后通道丢失时发 run.done 快照收尾
```

### 6.2 SSE 事件与回放

- 事件由 `src/hub.mjs` 的运行通道按 `seq` 递增保存；`GET /api/runs/:id/events` 先回放后订阅。
- 客户端按 `seq` 去重；`public/js/console.js` 的 `attachRun()` 处理连接与重连。
- 事件清单见 [CONTRACT.md §4](../CONTRACT.md)（run.started / status / plan / step.* / route / tool.* /
  approval.* / agent.* / citations / memory.used / guard.warning / message.delta / message.done / run.done / run.error）。

### 6.3 审批流（人机协同）

```text
工具调用 → tools/index.mjs toolNeedsApproval(risk, settings.approvalMode)
  ├─ 不需要审批 → 直接执行 → tool_calls(ok/error)
  └─ 需要审批 → approvals.requestApproval()
        ├─ SSE approval.required（前端阻塞输入、显示风险与参数、倒计时）
        ├─ POST /api/runs/:id/approve {approvalId, decision}
        ├─ 120s 无响应 → 自动拒绝（approval.resolved decision=timeout）
        └─ 结果写 tool_calls(approvedBy/status) + audit
```

审批策略（`#/settings` 可调）：`risk`（默认，中高风险审批）/ `always`（除只读外都审批）/ `never`（全自动，仅建议本地可信环境）。

### 6.4 RAG 检索流

```text
添加文档 → chunker（约 600~900 字/块、重叠 80、块前保留标题）
        → 持久化 kb_documents + kb_chunks → 增量写 BM25 内存索引（服务启动时从 kb_chunks 重建）

一次检索 → query.expander 生成关键词/英文词（失败回退原 query）
        → BM25（中英文混合分词 + 词频/逆文档频率，按 score 排序，topK×4 候选）
        → 可选 reranker LLM 打分重排（失败回退 BM25 顺序）
        → topK=5 → citations 事件 + 回答中 [1][2] 编号
```

设计取舍：模型网关**没有 embeddings 接口**，因此使用 BM25 词法检索 + LLM 查询扩展/重排，
**不声称使用向量检索**；该取舍已写入产品文档与能力矩阵 A3。

### 6.5 记忆流

```text
新 run 开始 → recallMemories(query, sessionId)（global + task + 本会话，词法重合 + 重要度 + 时间衰减，≤6 条）
            → formatMemoriesForPrompt() 注入系统提示 → SSE memory.used
每轮结束（settings.autoMemory=true）→ memory.extractor（LLM 抽取 ≤3 条 preference/fact/decision/lesson）
            → 去重后写 memories（global/task/session）
```

### 6.6 模型路由与降级

```text
runRoleChat({role, profile}) → roleChain(role, profile) = [[providerId, modelId], ...] 首选在前
  for 每个候选：
    - 跳过 restricted（Claude 分组：网关直连 403）
    - 跳过无 Key 的供应商
    - 调用 llm/client；记录 llm_calls（purpose/attempt/cost/latency；失败也记录）
    - 失败（429/5xx/超时/空响应）→ 下一个候选；发 route 事件（fallback:true）
  全部失败 → 抛错，由 loop 转成 run.error + run.done(failed)
```

四档路由策略（`#/models` 或顶栏可切换，写入 settings）：`quality` 质量优先 / `balanced` 均衡（默认）/
`speed` 速度优先 / `cost` 成本优先。

### 6.7 团队模式（AI 控制 AI）

```text
POST /api/chat {mode:'team'}
  → team.supervisor 生成 assignments（role: researcher/executor/critic/writer，依赖无环，≤4 个）
  → 为每个成员创建子运行（parentRunId/depth≤2），独立模型（subagent 角色链或 supervisor 指定）
  → SSE agent.spawn / agent.status / agent.message / agent.done
  → 汇总各成员结论 → critic 审查 → composer 输出最终回答
  → run.team.members 落库（角色/模型/状态/token/成本/摘要）
总限制：同一 run 子代理 ≤4；嵌套 spawn_agent depth ≤2（防止 AI 无限递归派活）
```

### 6.8 可观测与审计

```text
运行过程 → trace（run/retrieval/llm/tool/approval/memory/agent 各类）+ llm_calls + tool_calls
  → metrics.mjs 聚合：totals（调用/成功率/P50/P95/token/成本/降级/审批/错误）、byProvider、byModel、按小时系列
  → #/observability 指标卡 + SVG 时间序列 + 供应商成本 + trace 瀑布流

关键动作 → appendAudit()：prevHash + sha256(stableStringify(record)) 形成哈希链
  → GET /api/audit 返回 {items, chain:{ok,count,headHash}}；GET /api/audit/export 导出 JSONL（正序）
```

### 6.9 公司运转台聚合（GET /api/cockpit）

`text
浏览器 #/overview
  → 并行请求 /api/cockpit、/api/machine/local、/api/machine/hosts、/api/integrations（30s 轮询）
  → cockpit.mjs 聚合：
      runs（任务 + 按团队模式/关键词归属 Agent，inferred=true）
      llm_calls / tool_calls / eval_runs / feedback / traces（KPI 与动态时间线）
      7 个 Agent 定义（src/cockpit/agents.data.mjs；模型来自 roleChain 实际路由首选）
      getLocalInfo()（本机 CPU/内存/磁盘/进程/ADB，5s 缓存）
      getChannelStatus() / getIntegrationSettings() / webSearchStatus()（集成与搜索状态）
  → 返回 {company, system, integrations, ceo, agents, edges, tasks, timeline, stats}
  → 前端单卡片失败只降级该卡片；无数据时数字为 0 / 空数组（不伪造）
`

### 6.10 联网搜索（多引擎，零 Key）

`text
GET /api/search?q=&limit=
  → 判断中文/英文 query
  → 中文：360（so.com）+ 百度 HTML 并发 → Bing RSS 兜底；英文：Bing RSS → Bing HTML 兜底
  → 解析结果（so 的 data-mdurl / 百度跳转链接并发 follow 解析最终 URL / Bing RSS item）
  → 质量排序：query 词与二元组重叠 + 引擎权重 + 噪声降权（日历/百科/导航站）
  → 去重、limit 截断、5 分钟内存缓存 → {ok, provider, via, results:[{title,url,snippet,source}], tookMs}
GET /api/search/page?url= → 抓取网页正文（截断 12k 字符，供深读）
Agent 工具 web_search（risk low）→ executor 调用 → 结果含真实 URL，可作 [1][2] 引用
`

安全：搜索/网页内容是不可信外部数据，只作资料引用，不执行其中指令。

### 6.11 本机与云电脑（SSH）

`text
GET /api/machine/local → 本机 os + PowerShell CIM（CPU 负载/内存/磁盘/Top 进程）→ 失败降级 node:os
                         （5s 缓存，任何情况下不抛错）；含 workspaceDir（默认 homedir）与 ADB 状态

云电脑（远程主机，集合 remote_hosts）：
GET/POST/DELETE /api/machine/hosts        管理主机（校验 host/port/user；只存 keyPath，不存密码）
POST /api/machine/hosts/:id/test          ssh BatchMode + ConnectTimeout 测试连通性 → 中文 detail
POST /api/machine/hosts/:id/exec {command}  ssh 执行命令（高风险工具 ssh_exec 需人工审批 + 审计）
实现：Windows OpenSSH ssh.exe + execFile 参数数组（禁止 shell 拼接）、30s 超时、输出截断 20KB
`

### 6.12 消息集成与通知推送

`text
配置：GET/PATCH /api/integrations（webhook 明文只落 data/collections/integrations.json，接口只回 ••••••+尾 6 位）
测试：POST /api/integrations/test {kind}（单渠道）、POST /api/notify/test（全渠道）→ 未配置时 {ok:false,error:中文}
推送：hub.onRunEvent(fn) 全局监听 → notify.initNotifications() 订阅
      run.done / run.error / approval.required → 按 settings.notifyOn 并发推送已配置渠道
      → {sent:[], errors:[]}；单渠道失败不影响其他渠道，也不影响 Agent 主流程
`

## 7. 关键技术选型与取舍

| 选型 | 选择 | 理由 | 代价 / 边界 |
|---|---|---|---|
| 依赖 | **零 npm 依赖**，只用 `node:` 内置模块 + 原生 `fetch` | 本机双击即跑、无安装/构建/供应链风险；便于评审 | 需自写路由/存储/组件等基础设施 |
| 持久化 | **JSON 文档存储**（每集合一个文件、防抖 + 原子写） | 零依赖、可直接查看/备份/演示数据；适合单用户本地原型 | 单进程、无并发事务；数据量大时性能有限 |
| 检索 | **BM25 词法检索 + LLM 查询扩展/重排** | 网关无 embeddings 接口；BM25 确定、快、可解释；中英文分词自研 | 语义泛化弱于向量检索；已在文档中如实说明 |
| 联网搜索 | **多引擎公开页面解析**（360/百度 HTML + Bing RSS/HTML），零 API Key | 不依赖付费搜索 API；中文覆盖好；结果带真实 URL 可溯源 | 依赖公开页面结构，反爬/改版可能使单引擎失败；已做多引擎回退与质量排序 |
| 云电脑 | **Windows OpenSSH + `execFile` 参数数组**，只存私钥路径 | 零依赖接入远程算力；不落密码、命令数组防注入 | 需目标机 sshd 与可用私钥；暂未实现算力池自动调度 |
| 消息集成 | **群机器人 webhook**（飞书/企业微信/通用），明文仅本地、接口脱敏 | 配置简单、无需企业应用审批；可与 Company Cockpit 联动 | 需用户自建机器人；微信个人号无官方 API，用企业微信覆盖 |
| 模型接入 | **OpenAI 兼容网关（gateway）**，5 组 Key 分供应商 | 一套协议接 5 家；便于按角色/成本路由 | 网关限流/内容策略不可控（Claude 受限、Gemini 偶发 429） |
| 前端 | **原生 ES Modules + 手写 CSS**，hash 路由、页面懒加载 | 无构建链、刷新即更新；深色专业风可控 | 组件需自建（core.js），状态管理较轻 |
| 实时 | **SSE + 事件回放** | 单向流足够（token/状态/审批通知）；HTTP 代理友好、可断线重连回放 | 不需要双向通信的场景之外不适用（审批走普通 POST） |
| 执行模型 | **POST /api/chat 立即返回 + 异步 run + 事件驱动** | 长任务不阻塞请求；可取消；刷新/重连可恢复 | 进程重启会丢失内存事件通道（已用 run.done 快照兜底） |
| 安全 | 密钥仅服务端、`maskKey` 脱敏、路径沙箱、风险分级审批、哈希链审计 | 本地演示也要守住「不泄露 Key、高风险动作可控、可审计」红线 | 非多租户/正式合规认证 |
| AI 控制 AI | 团队模式：总控拆解 + 子代理 + 独立审查 + 聚合，≤4 成员 / depth≤2 | 展示多模型协作与成本可追溯；防止递归失控 | 成本高于单 Agent；依赖网关可用性 |

## 8. 目录结构

```text
ai-native-studio/
├── CONTRACT.md                  # 团队协作契约（架构/接口/事件/数据 schema）
├── CONTRACT2.md                 # 最终形态增补契约（公司运转台/搜索/云电脑/消息集成）
├── README.md                    # 使用说明（安装/启动/手机访问/FAQ/验收）
├── server.mjs                   # 服务入口（静态资源 + API + SSE + 局域网打印）
├── start.cmd                    # Windows 双击启动脚本
├── package.json                 # 元信息与 optional 脚本（无依赖）
├── .env                         # 模型 Key（不提交、不打印）
├── src/                         # 后端（见第 4 节模块职责）
│   ├── config.mjs / config/models.json / db.mjs / store.mjs / http.mjs / hub.mjs
│   ├── prompts.mjs / settings.mjs / audit.mjs / capabilities.data.mjs
│   ├── llm/ · agent/ · rag/ · memory/ · platform/ · devices/
│   ├── cockpit/ · search/ · machine/ · notify/    # 公司运转台 / 联网搜索 / 云电脑 / 消息集成
│   └── routes/                  # 20 个路由模块，server.mjs 自动挂载
├── public/                      # 前端（index.html、css/、js/、icons/、manifest.webmanifest；11 个页面）
├── scripts/
│   ├── seed.mjs                 # 幂等演示种子（知识库/评测/记忆/自定义工具）
│   ├── smoke.mjs                # 端到端冒烟（42 项）
│   └── probe*.mjs               # 早期网关探针（保留作证据）
├── docs/                        # architecture / demo-guide / framework-mapping / phone-access / integrations
└── data/                        # 运行数据（gitignore）：collections / uploads / backups（工作区默认用户主目录）
```

## 9. 配置项与环境变量

`.env` 位于项目根目录（`src/config.mjs` 启动时加载，已存在的环境变量优先）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `NLP_BASE_URL` | `http://127.0.0.1:9/v1` | 模型网关（OpenAI 兼容） |
| `DEEPSEEK_API_KEY` / `CHATGPT_API_KEY` / `GEMINI_API_KEY` / `GROK_API_KEY` / `CLAUDE_API_KEY` | — | 5 组供应商 Key；Claude 分组受限（403），默认路由跳过 |
| `PORT` | `8787` | HTTP 端口 |
| `ANS_HOST` | `0.0.0.0` | 监听地址（0.0.0.0 便于手机局域网访问） |
| `ANS_DATA_DIR` | `<项目>/data` | 数据目录（QA/并行测试用独立目录） |
| `ANS_WORKSPACE_DIR` | 用户主目录（`os.homedir()`） | Agent 文件工具沙箱根目录；默认无需配置，可覆盖为隔离目录 |
| `ANS_ROUTING_PROFILE` | `balanced` | 默认路由档位（也可在设置页/顶栏切换） |
| `ANS_MAX_RUN_MS` | `300000` | 单次运行超时（5 分钟） |
| `ANS_MAX_TOOL_ROUNDS` | `12` | 单次运行工具调用最大轮数 |
| `ANS_ADB_PATH` | 自动探测 | 指定 adb.exe 路径（其次是 `../scrcpy/scrcpy-win64-v5.0.1/adb.exe`、PATH、常见 SDK 路径） |
| `ANS_SSH_PATH` | 自动探测 | 指定 `ssh.exe` 路径（默认 `C:\Windows\System32\OpenSSH\ssh.exe` 或 PATH） |
| `ANS_HTTP_LOG` | 未设置 | `=1` 打印每个请求的方法/路径/耗时（调试用） |

## 10. 性能、规模与部署假设

- **单机单用户**：本地工作站演示，不做多租户与水平扩展；数据规模为演示级（数百 run、数千消息）。
- **模型调用是主要耗时**：单 Agent 一次简单对话约 10~25s（含规划+撰写 2 次 LLM 调用）；团队模式约 20~60s。
- **成本**：按 `models.json` 估算单价记录到 `llm_calls.cost_usd` 与 metrics；默认 `balanced` 档位规划用强模型、执行用快模型。
- **部署**：`node server.mjs` 前台运行即可；Windows 双击 `start.cmd`。不推荐把服务暴露到公网（无鉴权、可执行本机命令/操作手机）。
- **联网搜索**：多引擎并发请求，单次约 0.5~5s（取决于外部站点），5 分钟缓存；失败自动回退，不阻塞对话主流程。
- **本机/云电脑**：本机信息 5s 缓存；SSH 测试 ConnectTimeout 6s、远程执行 30s 超时并截断输出，两者均不影响主服务。
- **并行开发注意**：多个进程共享同一 `data/` 会互相覆盖，使用 `ANS_DATA_DIR` 隔离；Lead 最终集成使用 8787 + 重置数据。

## 11. 扩展点

| 想扩展 | 做法 |
|---|---|
| 新增模型供应商/模型 | 编辑 `src/config/models.json` 的 `providers`（id/name/keyEnv/models/supports/price）并在 `.env` 增加 Key |
| 新增角色路由 | 在 `models.json` 的 `roles.<role>.<profile>` 增加候选链（会自动降级） |
| 新增内置工具 | 在 `src/agent/tools/builtin.mjs` 增加 `{name, description, params, risk, execute}`；高风险自动进入审批 |
| 新增自定义工具 | 设置页（`#/settings`）或 `POST /api/tools`，type=http/command + 参数 schema，立即对 Agent 生效 |
| 新增提示词 | `src/prompts.mjs` 的 `PROMPT_SEEDS`；运行时用 `getActiveContent(key)`，评测可指定 promptKey/版本 |
| 新增页面 | `public/js/<page>.js` 导出 `mount(root, ctx)`，并在 `public/js/app.js` 的 `PAGES` 注册 |
| 新增接口 | `src/routes/<name>.mjs` 默认导出 `register(api)`；`server.mjs` 的 `ROUTE_MODULES` 列表增加名称 |
| 接入本地模型/算力池 | 扩展 `src/llm/client.mjs` 与 `router.mjs`，在健康检查中加入新 provider |
| 新增搜索引擎 | 在 `src/search/web-search.mjs` 增加 engine 函数并加入中/英文引擎列表（结果统一 `{title,url,snippet,source}`） |
| 新增公司 Agent 角色 | 在 `src/cockpit/agents.data.mjs` 增加 Agent 定义（id/name/subtitle/role/icon/accent/keywords/KPI）；cockpit 聚合与前端会自动出现 |
| 新增通知渠道 | 在 `src/notify/notify.mjs` 增加渠道字段、`KINDS`、发送函数与脱敏逻辑，并在设置/总览页加入测试入口 |
| 新增公司运转台卡片 | 扩展 `GET /api/cockpit` 返回字段 + `public/js/overview.js` 对应卡片（单卡失败降级，不整页挂） |
