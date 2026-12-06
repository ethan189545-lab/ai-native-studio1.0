# AI Native 能力框架 ↔ 实现对照表（26 项）

> 本文件是「AI Native 六大能力框架」逐项落地情况的唯一权威对照表，与能力矩阵页面
> （`#/capabilities`）和 `GET /api/capabilities` 使用同一份数据源 `src/capabilities.data.mjs`。
>
> **口径（2026-12-06，Lead 确认）**：六大块共 **26 项** —— A 底层架构与模型编排 5 项、
> B 意图驱动的交互 4 项、C 自主任务与执行能力 4 项、D 数据飞轮与持续进化 4 项、
> E 可信安全可控 5 项、F 开发者与运维配套 4 项。
> 当前状态：**已实现 18 项、部分实现 7 项、演示级 1 项**（完成度按「已实现 / 总数」计算 = 69.2%）。
>
> 状态含义：`done` = 已实现并有真实接口/页面可演示；`partial` = 核心链路可用但存在明确边界；
> `demo` = 演示级能力，需人工参与闭环。**不夸大、不把部分实现写成已实现。**

## 0. 如何使用本表

| 想确认什么 | 怎么做 |
|---|---|
| 数据总数是否为 26 | `curl http://127.0.0.1:8787/api/capabilities` → `summary.total === 26`；能力矩阵页徽标显示「26 项能力」 |
| 某项是否有真实代码 | 查本表「实现位置」列，直接打开对应文件/函数 |
| 某项是否能实际演示 | 查「页面/入口」列，或在「验证方式」列按步骤操作 |
| 冒烟是否覆盖 | `node scripts/smoke.mjs`（全部 42 项）；本表第 4 节列出能力项 ↔ 冒烟用例映射 |
| 状态徽标含义 | 能力矩阵页点击状态徽标有说明：✅ 已实现 / 🟡 部分实现 / 🧪 演示级 |

## 1. 六大块速览

| 块 | 主题 | 项数 | ✅ 已实现 | 🟡 部分实现 | 🧪 演示级 | 主要入口 |
|---|---|---:|---:|---:|---:|---|
| A | 底层架构与模型编排（智能内生） | 5 | 4 | 1 | 0 | `#/models`、`#/knowledge`、`#/console` |
| B | 意图驱动的交互 | 4 | 3 | 1 | 0 | `#/console` |
| C | 自主任务与执行能力 | 4 | 2 | 2 | 0 | `#/console`、`#/agents` |
| D | 数据飞轮与持续进化 | 4 | 2 | 1 | 1 | `#/observability`、`#/evals` |
| E | 可信、安全、可控 | 5 | 4 | 1 | 0 | `#/observability`、`#/settings` |
| F | 开发者与运维配套 | 4 | 3 | 1 | 0 | `#/models`、`#/observability`、`#/evals`、`#/settings` |
| **合计** | — | **26** | **18** | **7** | **1** | — |

框架与「智能内生 / 数据飞轮 / 人机协同 / 持续进化 + 可信底座」四本质的对应关系（来自
`GET /api/capabilities` 的 `essences` 字段，能力矩阵页顶部展示）：

| 四本质 + 可信底座 | 对应能力块 |
|---|---|
| 智能内生 | A 底层架构与模型编排、B 意图驱动的交互 |
| 数据飞轮 | D 数据飞轮与持续进化 |
| 人机协同 | C 自主任务与执行能力 |
| 持续进化 | D 数据飞轮与持续进化、F 开发者与运维配套 |
| 可信底座 | E 可信、安全、可控 |

## 2. 逐项对照表（26 项）

### A 底层架构与模型编排（智能内生）—— 5 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| A1 | 模型作为核心逻辑单元 | ✅ done | `src/config/models.json`（5 供应商 / 23 模型 / 9 角色 / 4 档位）；`src/config.mjs` `loadCatalog()` `roleChain()` `estimateCost()`；`src/llm/router.mjs` `runRoleChat()` `runRoleStream()`（失败降级 + `llm_calls` 记录）；`src/routes/models.mjs` | `#/models` | `GET /api/models` 返回 5 供应商、4 档位、roles、Claude `restricted:true`；models 页单模型真实测试；smoke `platform` 分组 |
| A2 | 上下文与记忆管理 | ✅ done | `src/memory/index.mjs`（`createMemory` / `recallMemories` / `formatMemoriesForPrompt`）；`src/memory/extractor.mjs`；`src/agent/loop.mjs` 每轮召回与注入；`src/routes/memory.mjs` | `#/memory` | 记忆三作用域 CRUD + 搜索；一次对话后 `memory.used` 事件与新增记忆；smoke `memory` 分组 |
| A3 | 检索与事实接地（RAG） | ✅ done | `src/rag/chunker.mjs`（600~900 字/块、重叠 80）；`src/rag/bm25.mjs`（内存索引、启动重建）；`src/rag/tokenizer.mjs`；`src/rag/index.mjs` `searchKnowledgeSmart()`（LLM 查询扩展/重排，失败回退 BM25）；`src/routes/knowledge.mjs`；**外部实时数据**：`src/search/web-search.mjs`（多引擎联网搜索，结果带真实 URL 可溯源） | `#/knowledge`、`#/overview` | 知识库文档 CRUD + `POST /api/knowledge/search` 返回 score；对话带引用卡片；`GET /api/search?q=` 返回带 URL 的真实结果；smoke `knowledge` / `cockpit` 分组 |
| A4 | 工具调用与智能编排 | ✅ done | `src/agent/tools/index.mjs`（注册/风险/审批判定）、`builtin.mjs`（检索/文件/命令/HTTP/图像/记忆）、`extended.mjs`（**web_search / local_system_info / ssh_list_hosts / ssh_exec / notify_user**）、`custom.mjs`、`phone.mjs`；`src/agent/executor.mjs`；`src/agent/loop.mjs`；`src/agent/approvals.mjs`；`src/machine/**`（本机/远程主机能力） | `#/console` | 工具调用记录 `tool_calls`；高风险命令/SSH 暂停等待审批；对话中 `web_search` 返回可引用 URL；smoke `chat` + `cockpit` + `platform`（自定义工具执行）分组 |
| A5 | 感知多模态 | 🟡 partial | 图片输入：`public/js/console.js` 附件 → `POST /api/uploads` → vision `image_url`；图像生成：`builtin.mjs` `generate_image`（Grok Imagine 外链 → 下载到 `data/uploads`）；语音输入：`console.js` Web Speech `SpeechRecognition`。**语音播报、视频/传感器未接入** | `#/console` | 工作台点击回形针上传图片后提问；对支持视觉的模型可描述图片；语音输入按钮（浏览器支持时显示） |

### B 意图驱动的交互—— 4 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| B1 | 自然意图理解 | ✅ done | `src/agent/planner.mjs` `planRun()` `normalizePlan()`；提示词 `planner`（`src/prompts.mjs`）；`src/agent/loop.mjs` 规划→执行 | `#/console` | 只输入一句目标即可开始；SSE `plan` 事件含 summary/complexity/steps；smoke `chat` 断言 `plan` 事件 |
| B2 | 动态生成式 UI | ✅ done | `src/agent/composer.mjs` `parseComposerOutput()` 解析 ` ```ui ` 块；`src/prompts.mjs` `UI_SPEC_RULES`（表格/指标/图表/表单/卡片/时间线/动作/代码）；`public/js/generative-ui.js` 安全渲染；表单回传由 `console.js` 处理 | `#/console` | 让 AI 输出对比表格/指标卡/表单；表单提交后继续对话；UI JSON 非法时安全降级为 Markdown |
| B3 | 持续对话式交互 | ✅ done | `src/routes/chat.mjs`（会话 CRUD + 异步 run）；`src/hub.mjs` `createRunChannel`（事件回放 + 订阅）；`src/routes/runs.mjs`（SSE 回放、`cancel`）；`public/js/console.js` 断线重连、停止、恢复最近 run | `#/console` | 同一会话多轮追问；运行中「停止」；刷新页面恢复最近会话；smoke `chat` 会话 CRUD 项 |
| B4 | 个性化自适应 | 🟡 partial | 记忆注入偏好（`formatMemoriesForPrompt`）；路由档位与审批策略可调（`src/settings.mjs`、`#/settings`）；模型健康与设备状态自适应提示。**无多用户权限体系与完整用户画像** | `#/settings`、`#/memory` | 设置页改路由档位/审批模式后立即生效；记忆中的偏好会进入后续回答的上下文 |

### C 自主任务与执行能力—— 4 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| C1 | Agent 式任务规划 | ✅ done | `src/agent/planner.mjs`；`src/agent/loop.mjs` `executeRun()`（规划→检索→逐步执行→审查→撰写）；`src/agent/team.mjs`（多代理）；`public/js/console.js` 计划/步骤实时状态、`agents.js` 团队页 | `#/console`、`#/agents` | SSE `plan`/`step.started`/`step.done`；团队模式 `agent.*` 事件；smoke `chat` 两项（单 Agent + 团队） |
| C2 | 自动执行 + 人机协同 | ✅ done | `src/agent/tools/index.mjs` `toolNeedsApproval()`（read/low/medium/high + 设置策略）；`src/agent/approvals.mjs`（pending map、120s 超时自动拒绝）；`src/routes/runs.mjs` `POST /api/runs/:id/approve`；`src/routes/approvals.mjs` | `#/console` | 发起 `run_command` 等高风险操作 → 审批卡阻塞输入 → 批准/拒绝后继续；`GET /api/approvals/pending` |
| C3 | 预测、推荐与决策辅助 | 🟡 partial | `src/agent/verifier.mjs` `verifyEvidence()` 审查证据与置信度；`composer` 输出 `confidence/confidenceNote/nextSteps`；前端展示置信度与下一步建议。**未接入实时业务预测模型** | `#/console` | 回答下方显示置信度徽标与依据；信息不足时明确说明不确定 |
| C4 | 状态感知与主动响应 | 🟡 partial | `src/platform/provider-health.mjs`（供应商健康/延迟/错误，10 分钟缓存）；`src/devices/adb.mjs` `getAdbStatus()`（ADB/设备状态）；`src/machine/local.mjs`（CPU/内存/磁盘/进程实时采集）；`src/cockpit/cockpit.mjs`（公司运转台状态聚合）；`src/search/web-search.mjs` `webSearchStatus()`、`src/notify/notify.mjs` `getChannelStatus()`；前端顶栏健康点、模型页、设备页、**公司运转台**提示。**无业务事件总线/传感器接入** | `#/models`、`#/devices`、`#/overview` | `POST /api/models/refresh` 真实探测；`GET /api/machine/local` 真实 CPU/内存/磁盘；公司运转台顶部状态徽标与右栏面板；无设备/无云主机时引导而非报错 |

### D 数据飞轮与持续进化—— 4 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| D1 | 业务即数据生产 | ✅ done | `src/agent/trace.mjs` `recordTrace()`；`src/platform/llm-calls.mjs` `recordLlmCall()`；`src/platform/metrics.mjs` `computeMetrics()`；`src/routes/traces.mjs`；运行/消息/工具调用全部落 `data/collections/*.json` | `#/observability` | 一次对话后 `GET /api/runs/:id` / `traces` / `llm-calls` / `tool-calls` 均有记录；metrics 聚合真实数据；smoke `chat` 落库断言 |
| D2 | 反馈评估回路 | ✅ done | `src/routes/feedback.mjs`（赞/踩/纠正 + 统计 + 回写消息）；`src/platform/evals.mjs`（关键词 30% + `eval.judge` 评审 70%、并发 ≤3、90s 超时、结果落库）；`src/prompts.mjs` 版本管理；`src/routes/evals.mjs` / `routes/prompts.mjs` | `#/evals` | 回答点踩 → 负反馈箱可见；运行评测得到分数/通过率/成本；提示词新建版本→激活→回滚；smoke `evals` 分组 |
| D3 | 持续自适应优化 | 🧪 demo | `src/platform/prompt-optimizer.mjs` `optimizePrompt()`（负反馈 + 当前提示词 → 改进草案，不自动激活）；`POST /api/prompts/:key/optimize`；`public/js/evals.js`「生成优化草案」 | `#/evals` | 负反馈箱勾选反馈 → 生成草案 → 人工激活；完整微调/在线学习未实现 |
| D4 | 数据治理内嵌 | 🟡 partial | `src/audit.mjs`（哈希链审计）；`src/settings.mjs`（`retentionDays`）；`src/agent/guardrails.mjs`（注入扫描/密钥脱敏/路径沙箱）；`src/agent/tools/index.mjs`（风险分级）；写入前备份（`builtin.mjs` → `data/backups`）。**字段级脱敏策略与数据质量规则引擎待完善** | `#/settings`、`#/observability` | 设置页查看/修改保留期与安全开关；可观测页校验哈希链并导出 JSONL；命中提示注入时 `guard.warning` |

### E 可信、安全、可控—— 5 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| E1 | 不确定性感知 | ✅ done | `src/agent/composer.mjs`（解析 `meta.confidence/confidenceNote`）；`src/agent/verifier.mjs`；系统提示词明确「不确定要说不知道」；前端 `console.js` 置信度徽标；`observability.js` 引用覆盖率 | `#/console`、`#/observability` | 回答显示置信度百分比与依据；无引用时提示补充来源；smoke 断言 `message.done.confidence` 类型 |
| E2 | 可审计、可追溯 | ✅ done | `src/audit.mjs` `appendAudit()`/`verifyAuditChain()`（stableStringify + sha256 哈希链）；`src/agent/trace.mjs`；`src/routes/traces.mjs` `GET /api/audit`、`GET /api/audit/export` | `#/observability` | `GET /api/audit` → `chain.ok === true`；前端「校验哈希链」+ 导出 JSONL；smoke `platform` 审计项 |
| E3 | 安全防护 | ✅ done | `src/agent/guardrails.mjs`（`scanUserInput`/`scanExternalContent`/`redactSecrets`/`sanitizeOutput`/`resolveWorkspacePath`）；`src/config.mjs` `maskKey()`；命令执行需审批；`src/llm/client.mjs` 不回传 Key；`settings.mjs` `allowShell/allowFileWrite` | `#/settings` | 接口响应无完整 Key（smoke `security` 扫描 `.env` 全部 Key）；文件工具越界被拒；注入内容触发 `guard.warning` |
| E4 | 可回滚、可撤销 | ✅ done | 文件工具写入前自动备份到 `data/backups/<runId>/` 并返回 `backupPath` + 恢复提示（可手动回滚）；运行可取消（`POST /api/runs/:id/cancel`）；审批动作写入 `tool_calls` 与审计 | `#/console` | 让 AI 覆盖工作区文件 → 返回备份路径与恢复提示；取消运行 → 状态 `cancelled` |
| E5 | 合规对齐 | 🟡 partial | `src/prompts.mjs` 系统提示内置安全/合规约束；高风险动作强制人工确认；网关侧内容策略；审计留痕。**不构成正式法规合规认证** | `#/settings` | 查看提示词全文（`GET /api/prompts/system.console`）；审批与审计链路可查 |

### F 开发者与运维配套—— 4 项

| 编号 | 能力项 | 状态 | 实现位置（代码/接口） | 页面/入口 | 验证方式 |
|---|---|---|---|---|---|
| F1 | 模型/提示词版本管理 + 评测流水线 | ✅ done | `src/prompts.mjs`（`bumpPromptVersion`/`activatePromptVersion`/`resetPrompt`，14 个默认提示词）；`src/routes/prompts.mjs`；`src/platform/evals.mjs`（评测固定记录提示词版本与模型） | `#/evals` | 提示词列表/全文/新建版本/激活/回滚；评测运行结果关联版本号；评测页版本面板 |
| F2 | 可观测性 | ✅ done | `src/platform/metrics.mjs`（totals/byProvider/byModel/series/P50/P95）；`src/routes/traces.mjs`（traces/llm-calls/tool-calls/metrics/audit）；`public/js/observability.js`（指标卡、SVG 时间序列、成本占比、瀑布流、错误筛选） | `#/observability` | 指标卡与时间序列来自真实记录；trace 点击查看瀑布流；按错误筛选 |
| F3 | 弹性调度 | 🟡 partial | `src/llm/router.mjs`（四档路由、失败自动降级、受限模型跳过、429/5xx/超时处理、每次尝试记 `llm_calls`）；`src/llm/client.mjs`（超时/错误分类）；`src/platform/provider-health.mjs`（健康缓存）；**`src/machine/ssh.mjs`（云电脑/远程主机接入：本机执行与远程算力并行）** | `#/models`、`#/overview` | 模型页切档位观察角色链变化；真实触发一次降级可见 `fallback` 路由徽标；公司运转台「云电脑 / 远程主机」可添加/测试/远程执行（高风险审批）。**未实现真正的算力池自动调度** |
| F4 | 扩展能力 | ✅ done | `src/platform/custom-tools.mjs`（HTTP/命令两类，参数 schema、模板变量、风险等级）；`src/routes/tools.mjs`；`src/agent/tools/custom.mjs` `loadCustomTools()`；`public/js/settings.js` 自定义工具 CRUD + 测试；seed 内置 `local_health_check` 示例；**`src/notify/notify.mjs`（飞书/企业微信/通用 webhook 消息集成，运行完成/审批/错误推送）**、`src/routes/{integrations,notify}.mjs` | `#/settings`、`#/overview` | 设置页新建 HTTP 工具 → 测试 → Agent 可调用；公司运转台「消息集成」配置/测试/未配置优雅提示；smoke `platform` + `cockpit` 分组 |

## 3. 部分实现 / 演示级项与后续演进

| 项 | 现状边界 | 后续演进建议 |
|---|---|---|
| A5 感知多模态 | 图片输入/图像生成/语音输入可用；视频、传感器未接入 | 接入摄像头/屏幕录制；增加视频理解模型路由 |
| B4 个性化自适应 | 记忆偏好注入 + 档位/审批可调；无多用户与画像 | 增加多用户与权限体系（租户/角色）；偏好面板 |
| C3 预测推荐 | 有置信度/依据/下一步建议；无业务预测模型 | 接入业务数据集与轻量预测/排序模型 |
| C4 状态感知 | 供应商/设备/本机资源/公司任务与搜索·集成状态可见；无事件总线 | 增加事件订阅（文件/任务/设备事件）与主动提醒 |
| D3 持续自适应 | 提示词草案 + 人工激活；无微调/在线学习 | 评测集扩容 + 自动 A/B；探索小模型微调 |
| D4 数据治理 | 哈希链审计/脱敏/沙箱/保留期；无字段级策略引擎 | 字段级脱敏规则、数据质量规则、导出脱敏 |
| E5 合规对齐 | 安全约束与审批审计；无认证 | 对接企业合规清单；保留期自动清理任务 |
| F3 弹性调度 | 降级/重试/健康缓存 + 本机与 SSH 云电脑并行；无算力池自动调度 | 算力池接入与队列调度；按成本预算限流 |

## 4. 能力项 ↔ 冒烟/验收证据映射

`node scripts/smoke.mjs` 共 42 项（分组见下），通过后可按此表确认能力项有真实证据：

| 能力项 | 冒烟/验收证据 |
|---|---|
| A1 / F3 | `platform`：`GET /api/models`（5 供应商、4 档位、Claude 受限、Key 脱敏）；`#/models` 单模型测试 |
| A2 / B4 | `memory`：种子记忆存在 + CRUD/检索；对话中 `memory.used` |
| A3 | `knowledge`：seed 3 篇/16 块检索命中、集合与文档 CRUD、检索 score > 0；`cockpit`：`GET /api/search` 真实联网结果带 URL |
| A4 / C1 / C2 | `chat`：单 Agent 真实 run（SSE plan/route/message.done/run.done + 落库）；团队模式 `agent.spawn/done` + `team.members`；`GET /api/approvals/pending`；`cockpit`：云电脑主机 CRUD + SSH 测试优雅失败 + 删除 |
| A5 | 人工：#/console 图片附件、语音按钮；`generate_image` 工具（需 Grok Key） |
| B1 / B2 / B3 | `chat`：`plan`/`message.done` 事件、会话 CRUD；人工：生成式 UI 表单回传、断线重连 |
| D1 / F2 | `chat` 后 `metrics.totals`、`traces`、`llm-calls` 非空；`#/observability` 页面 |
| D2 / D3 / F1 | `evals`：4 条 seed 用例、真实评测 run（score/passRate/cost）、用例 CRUD；人工：提示词版本激活/回滚、优化草案 |
| D4 / E2 | `platform`：`GET /api/audit` `chain.ok=true` + JSONL 导出；`security`：无 Key 泄漏扫描 |
| E1 / E3 / E4 / E5 | `security`：404 中文 JSON、Key 泄漏扫描；人工：审批卡、文件备份路径、越界路径拒绝 |
| F4 | `platform`：自定义工具 CRUD + 真实 HTTP 执行；seed 的 `local_health_check`；`cockpit`：`/api/integrations` 脱敏 + 测试中文错误 + `/api/notify/test` 优雅返回 |
| 手机访问 / PWA | `base`：`/manifest.webmanifest`、`/icons/icon.svg` 200；`GET /api/system.lanUrls` |
| 设备桥 | `devices`：status/refresh 结构、无设备时 info/screenshot 返回中文 JSON 错误 |
| 公司运转台 | `cockpit`：`GET /api/cockpit` 7/7 Agent、6 业务 Agent + CEO、edges、tasks/timeline、本机 CPU/内存/磁盘、集成与搜索状态；`overview` 页面正常渲染 |
| 本机 / 云电脑 | `cockpit`：`GET /api/machine/local` 真实 CPU/内存/磁盘/主目录；`/api/machine/status`（ssh）；`/api/machine/hosts` 空态 + CRUD + `test` 中文失败说明 |
| 消息集成 | `cockpit`：`GET /api/integrations`（webhook 脱敏、channels、webSearch）、`POST /api/integrations/test` 未配置中文错误、`POST /api/notify/test` 优雅返回 |

## 5. 最终形态新增模块 ↔ 26 项能力矩阵映射（总数仍为 26）

> 最终形态新增的模块**不新增能力项**，而是作为既有能力项的实现证据（与 `GET /api/capabilities` 的 26 项口径一致）：

| 新增模块 / 页面 | 对应能力项 | 实现位置 | 验证入口 |
|---|---|---|---|
| 公司运转台 `#/overview`（7 Agent 组织视图、任务/动态、本机/云电脑/搜索/集成） | A4、C1、C4、D1、F4（A1 角色模型自动取 roleChain） | `src/cockpit/**`、`src/routes/cockpit.mjs`、`public/js/overview.js` | `GET /api/cockpit`；smoke `cockpit` |
| 多引擎联网搜索（中文 360/百度 + Bing、英文 Bing，零 Key） | A3（检索与事实接地）、A4（web_search 工具） | `src/search/web-search.mjs`、`src/routes/search.mjs`、`src/agent/tools/extended.mjs` | `GET /api/search?q=AI Native`；smoke `cockpit` |
| 本机信息 + 云电脑（SSH 远程主机） | C4（状态感知）、F3（弹性调度/远程算力）、A4（ssh_exec 工具） | `src/machine/**`、`src/routes/machine.mjs` | `GET /api/machine/local`、`/api/machine/status`、hosts CRUD |
| 飞书 / 企业微信 / 通用 webhook 通知 | F4（扩展能力）、C4（状态/通知） | `src/notify/notify.mjs`、`src/routes/{integrations,notify}.mjs` | `GET /api/integrations`、`POST /api/integrations/test`、`POST /api/notify/test` |
| 无需配置工作区（默认用户主目录） | A4（文件工具）、B4（个性化） | `src/config.mjs`（`workspaceDir: homedir()`） | `GET /api/system` / `GET /api/machine/local` 的 `workspaceDir` |

## 6. 文案与实现的一致性核对

> QA 在 2026-12-06 集成验证时对「能力矩阵文案 ↔ 实际代码」逐项核对，发现 2 处表述偏差并已由 Lead
> 修正 `src/capabilities.data.mjs`（本文件与能力矩阵页随之同步），当前 **26 项文案与实现一致**：

1. **A5 感知多模态**：原文案含"语音播报"；实际 `console.js` 只实现语音输入（`SpeechRecognition`），
   未实现 `speechSynthesis` 播报。已修正为「浏览器语音输入（Web Speech）；语音播报、视频与传感器信号尚未接入」。
2. **E4 可回滚、可撤销**：原文案含"支持一键撤销"；实际为写入前自动备份到 `data/backups/<runId>/`、
   工具结果返回备份路径与恢复提示（手动回滚），无一键撤销按钮/接口。已修正为
   「文件工具写入前自动备份到 data/backups（返回备份路径与恢复提示，可手动回滚）；运行可取消；审批动作可追溯」。

其余 24 项经核对实现位置、接口与页面行为均与文案一致；`GET /api/capabilities` 的
`summary.total=26`、`done=18 / partial=7 / demo=1` 与本文一致。
