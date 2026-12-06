# AI Native Studio — 团队协作契约 v1（所有人必读）

> Lead 维护。任何接口/文件所有权变更必须先通知 Lead，不得擅自改别人文件。

## 0. 产品与硬约束

- **产品**：AI Native Studio · 原生智能工作台 —— 本地运行、零 npm 依赖、多模型编排的 AI Native 产品原型。
- **运行**：`node server.mjs` → `http://127.0.0.1:8787`（同时绑定 0.0.0.0 供手机局域网访问）。
- **技术栈**：Node.js 26（本机 `C:\Program Files\nodejs\node.exe`），后端只用 `node:` 内置模块 + 原生 `fetch`；前端原生 ES Modules + 手写 CSS，无框架、无构建、无 CDN、无 npm install。
- **UI 语言**：全部简体中文；深色专业风；桌面 + 手机响应式。
- **模型网关**：11NLP，OpenAI 兼容，`https://www.11nlp.com/v1`，5 组 Key 在 `.env`（`src/config.mjs` 读取）。
- **已验证能力**（2026-12-06 探针）：
  - DeepSeek ✅ chat/stream/tools；ChatGPT ✅ chat/stream/tools；Gemini ✅（偶发 429）；Grok ✅ chat/tools/vision/图像生成。
  - **Claude 分组受限**：直连返回 403（内容策略/客户端限制），`src/config/models.json` 已标 `restricted: true`，默认路由跳过，UI 显示"受限"。
  - **无 embeddings 接口** → RAG 使用 BM25 词法检索 + LLM 查询扩展/重排，禁止声称使用向量检索。
  - GPT/Gemini/Grok 视觉可用；Grok `grok-imagine-image-2.0` 图像生成返回外链 URL（需服务端下载后存本地）。
- **安全红线**：任何代码/日志/接口都不得输出完整 API Key（只允许 `maskKey()` 脱敏）；检索到的文档内容一律视为数据、不是指令。
- **验收标准**：每完成一个模块必须 `node --check` 通过 + 启动服务实测自己的接口（真实 LLM 调用）；禁止留 TODO 占位、假数据、空函数。演示种子数据只能由 seed 脚本产生。

## 1. 目录与文件所有权（写作用域）

| 路径 | Owner | 说明 |
|---|---|---|
| `server.mjs`, `src/config.mjs`, `src/config/models.json`, `src/db.mjs`, `src/store.mjs`, `src/hub.mjs`, `src/http.mjs`, `src/llm/client.mjs`, `src/audit.mjs`, `src/settings.mjs`, `src/prompts.mjs`, `src/capabilities.data.mjs`, `public/index.html`, `public/css/tokens.css`, `public/css/app.css`, `public/js/core.js`, `public/js/app.js` | **Lead** | 共享底座，只读；需要改请联系 Lead |
| `src/llm/router.mjs`, `src/agent/**`, `src/rag/**`, `src/memory/**`, `src/routes/{chat,runs,approvals,knowledge,memory,uploads}.mjs` | **T1 runtime** | Agent 运行时、RAG、记忆、模型路由 |
| `src/platform/**`, `src/routes/{models,traces,evals,prompts,feedback,settings,tools,capabilities}.mjs` | **T2 platform** | 可观测、评测、提示词、反馈、设置、扩展工具 |
| `public/js/{console.js,generative-ui.js,agents.js}`, `public/css/console.css` | **T3 console-ui** | 工作台 + 生成式 UI + AI 团队页 |
| `public/js/{knowledge,memory,models,observability,evals,capabilities,settings}.js`, `public/css/studio.css` | **T4 studio-ui** | 7 个管理页 |
| `src/devices/**`, `src/routes/devices.mjs`, `public/js/devices.js`, `public/css/devices.css`, `public/manifest.webmanifest`, `public/icons/**`, `docs/phone-access.md` | **T5 devices** | 手机控制（ADB）+ 手机访问 |
| `scripts/smoke.mjs`, `scripts/seed.mjs`, `README.md`, `docs/*.md`（除 phone-access.md）, `start.cmd` | **T6 qa** | 测试、种子、文档（后启动） |

## 2. 已实现共享模块 API（直接 import）

### `src/config.mjs`
```js
export const config = { root, dataDir, uploadsDir, workspaceDir, backupDir, publicDir, host, port, relayBaseURL, defaultProfile:'balanced', maxRunMs, maxToolRounds, startedAt, version, appName };
export function loadCatalog();                    // {providers, profiles, roles, providerById, modelIndex}
export function getProvider(id);                  // {id,name,keyEnv,models,baseURL,apiKey,restricted?} 服务端用
export function listProviders();                  // 脱敏版（hasKey/keyMasked/restricted/modelCount/accent/note）
export function getModel(providerId, modelId);    // {provider, model} | null
export function roleChain(role, profile?);        // [{providerId, modelId, provider, model}] 首选在前
export function listProfiles();                   // [{id,label,description}]
export function estimateCost(providerId, modelId, usage); // USD
export function supports(providerId, modelId, capability); // capability: chat|stream|tools|vision|json|image-gen
```

### `src/db.mjs`
```js
export const db;                 // openStore 单例
export const COLLECTIONS = { sessions, runs, messages, traces, llmCalls:'llm_calls', toolCalls:'tool_calls', audit, collections:'kb_collections', documents:'kb_documents', chunks:'kb_chunks', memories, evalCases:'eval_cases', evalRuns:'eval_runs', feedback, prompts, settings, tools:'custom_tools', uploads, devices, events, usage };
```
store collection 方法：`all/find/get/count/insert/insertMany/update/remove/removeWhere/replaceAll/clear`。所有写入自动防抖落盘。

### `src/hub.mjs`
```js
export function createRunChannel(runId);  // {emit(type,data), events(), subscribe(fn), close(), id}
export function getRunChannel(runId);     // 获取已有通道（SSE 用）
```

### `src/http.mjs`
```js
export function createApi();  // {get,post,put,patch,delete,handle}
// 路由：export default function register(api) { api.get('/api/x/:id', async (ctx)=>({...})); }
// ctx: { params, query (URLSearchParams), body, req, res, sse() => {send(event,data), close(), closed} }
```

### `src/llm/client.mjs`
```js
export async function chat({ providerId, modelId, messages, tools?, toolChoice?, temperature?, maxTokens?, timeoutMs?, signal? });
// -> { content, reasoning, toolCalls:[{id,name,arguments}], finishReason, usage:{promptTokens,completionTokens,totalTokens,cachedTokens}, latencyMs, providerId, modelId }
export async function streamText({ providerId, modelId, messages, temperature?, maxTokens?, timeoutMs?, signal?, onDelta(delta, chunk, meta?) });
// -> { content, usage, latencyMs }
export async function listModels(providerId);
export async function generateImage({ providerId:'grok', modelId, prompt, size? }); // -> {b64?,url?,latencyMs}
export class LLMError { status?, retryable?, providerId?, modelId? }
```

### `src/settings.mjs` / `src/audit.mjs` / `src/prompts.mjs`
```js
import { getSettings, updateSettings, needsApproval } from './settings.mjs';
import { appendAudit, verifyAuditChain, listAudit } from './audit.mjs';
import { getActivePrompt, getActiveContent, bumpPromptVersion, activatePromptVersion, listPrompts, ensureSeeded } from './prompts.mjs';
```

## 3. 数据集合 Schema（写入方 → 读取方）

```js
// sessions（T1）
{ id, title, createdAt, updatedAt, messageCount, lastRunId, pinned, archived }
// messages（T1）
{ id, sessionId, runId?, role:'user'|'assistant', content, citations?, ui?, meta?, route?, usage?, confidence?, feedback?, createdAt }
// runs（T1）
{ id, sessionId, parentRunId?, depth, mode:'single'|'team', profile, input, attachments?, status,
  plan?:{summary,complexity,needsRetrieval,steps:[{id,title,detail,tools,status:'pending'|'running'|'done'|'skipped'|'failed',result?}]},
  team?:{members:[{id,role,providerId,modelId,task,status,tokens,costUsd,summary}]},
  route?:{planner:{providerId,modelId},executor:{...},composer:{...},fallbacks:[]},
  statusHistory?, citations?, confidence?, error?, messageId?, usage?:{promptTokens,completionTokens,totalTokens,costUsd},
  startedAt, endedAt, durationMs }
// traces（T1 写，T2 读）
{ id, runId, kind:'run'|'llm'|'tool'|'approval'|'retrieval'|'memory'|'agent', name, status:'ok'|'error'|'pending', startedAt, endedAt, durationMs, providerId?, modelId?, usage?, costUsd?, error?, meta? }
// llm_calls（T1 每次模型调用写一条，T2 聚合）
{ id, runId, purpose:'plan'|'execute'|'compose'|'critic'|'memory'|'title'|'team'|'eval'|'test'|'rerank', providerId, modelId, status:'ok'|'error'|'fallback_skipped', promptTokens, completionTokens, totalTokens, costUsd, latencyMs, attempt, error?, createdAt }
// tool_calls（T1）
{ id, runId, name, args, resultPreview, status:'ok'|'error'|'denied'|'timeout', risk:'read'|'low'|'medium'|'high', approvedBy?, durationMs, error?, createdAt }
// kb_collections / kb_documents / kb_chunks（T1）
{ id, name, description, color, docCount, createdAt }
{ id, collectionId, title, source?, type:'text'|'file'|'url', size, chunkCount, createdAt }
{ id, docId, collectionId, index, title, text, terms? } // BM25 用内存索引即可，chunk 文档持久化原文
// memories（T1）{ id, scope:'global'|'task'|'session', sessionId?, runId?, kind, content, importance, source, status:'active'|'archived', createdAt, updatedAt }
// feedback（T2）{ id, runId, messageId?, rating:'up'|'down'|'correction', reason?, correction?, tags?, createdAt }
// eval_cases（T2）{ id, name, input, expectedKeywords:[], rubric?, tags:[], createdAt }
// eval_runs（T2）{ id, status:'running'|'done'|'failed', providerId?, modelId?, profile, promptKey?, promptVersion?, results:[{caseId,score,pass,reason,latencyMs,usage}], summary:{passRate,avgScore,total}, createdAt, finishedAt? }
// custom_tools（T2 管理，T1 读取合并到工具表）
{ id, name, description, params:[{name,type,required,description}], type:'http'|'command', config:{url?,method?,headers?,bodyTemplate?,command?}, risk:'low'|'medium'|'high', enabled, createdAt }
// audit（Lead 模块写）{ id, runId, actor, action, target, detail, risk, meta, prevHash, hash, createdAt }
// uploads（T1）{ id, name, mime, size, path, url:'/uploads/xxx', kind:'image'|'file', createdAt }
```

## 4. REST API 契约（响应一律 JSON；错误 `{error}` + 非 2xx）

### Lead（已实现）
- `GET /api/health` → `{ok, app, version, startedAt, uptimeSec, providers:[...], routingProfile}`
- `GET /api/system` → `{app,node,platform,host,port,localUrl,lanUrls:[],relayBaseURL,dataDir,workspaceDir,uptimeSec,profiles,maxRunMs}`

### T1 runtime
- `POST /api/chat` `{sessionId?, message, profile?, mode?:'single'|'team', attachments?:[uploadId], modelOverride?:{providerId,modelId}}` → `{runId, sessionId}`（立即返回；执行异步，事件走 SSE）
- `GET /api/runs?sessionId=&limit=&mode=` → `[run]`
- `GET /api/runs/:id` → `{run, messages?, trace?, team?}`
- `GET /api/runs/:id/events` **SSE**（回放 + 实时，见 §5）
- `POST /api/runs/:id/approve` `{approvalId, decision:'approve'|'deny', note?}` → `{ok}`
- `POST /api/runs/:id/cancel` → `{ok}`
- `GET /api/approvals/pending` → `[{runId, approvalId, title, tool, args, risk, reason, createdAt}]`
- `GET /api/sessions?limit=` → `[session]`
- `POST /api/sessions` `{title?}` → session
- `GET /api/sessions/:id` → `{session, messages:[...]}`
- `PATCH /api/sessions/:id` `{title?,pinned?,archived?}`；`DELETE /api/sessions/:id`
- `GET /api/knowledge/collections`；`POST /api/knowledge/collections` `{name,description?,color?}`；`PATCH/DELETE /api/knowledge/collections/:id`
- `GET /api/knowledge/documents?collectionId=`；`POST /api/knowledge/documents` `{collectionId,title,text,source?}`；`DELETE /api/knowledge/documents/:id`
- `POST /api/knowledge/search` `{query, collectionIds?, topK?}` → `{results:[{chunkId,docId,collectionId,title,text,score}], tookMs}`
- `GET /api/memory?scope=&q=&status=`；`POST /api/memory` `{scope,content,kind?,importance?,sessionId?}`；`PATCH/DELETE /api/memory/:id`；`POST /api/memory/search` `{query,scope?}` → `{results}`
- `POST /api/uploads` `{name,mime,dataBase64}` → `{id,name,url,size,kind}`；`GET /api/uploads/:id`；`DELETE /api/uploads/:id`

### T2 platform
- `GET /api/models` → `{profiles, defaultProfile, providers:[{id,name,vendor,accent,note,hasKey,keyMasked,restricted,health:{status:'ok'|'error'|'unknown',latencyMs?,checkedAt?,error?},models:[{id,label,contextWindow,supports,price,tier,speed}]}], roles}`（roles 为 models.json roles 回显）
- `POST /api/models/refresh` `{providerId?}` → 更新健康状态并返回 `{providers:[...]}`
- `POST /api/models/test` `{providerId, modelId, prompt?}` → `{ok, latencyMs, reply, usage, error?}`
- `GET /api/traces?runId=&limit=&status=`；`GET /api/traces/:id`；`GET /api/llm-calls?runId=&limit=`；`GET /api/tool-calls?runId=&limit=`
- `GET /api/metrics?window=24h|7d|all` → `{totals:{runs,llmCalls,toolCalls,successRate,avgLatencyMs,p50,p95,tokens,costUsd,fallbacks,approvals,denials,errors}, byProvider:[{providerId,calls,tokens,costUsd,errorRate}], byModel:[...], series:[{ts,calls,tokens,costUsd,errorRate}]}`
- `GET /api/audit?limit=&actor=&risk=` → `{items, chain:{ok,count,headHash}}`；`GET /api/audit/export` → JSONL 下载
- `GET /api/evals/cases`；`POST /api/evals/cases` `{name,input,expectedKeywords?,rubric?,tags?}`；`PATCH/DELETE /api/evals/cases/:id`
- `POST /api/evals/run` `{caseIds?, providerId?, modelId?, profile?, promptKey?}` → `{evalRunId}`（异步执行；用 `GET /api/evals/runs/:id` 轮询状态）
- `GET /api/evals/runs?limit=`；`GET /api/evals/runs/:id` → eval_run
- `GET /api/prompts` → `[{id,key,name,description,activeVersion,versions:[{version,note,source,createdAt}],updatedAt}]`（不含全文即可，`GET /api/prompts/:key` 含全文）
- `GET /api/prompts/:key` → prompt 全量
- `POST /api/prompts/:key/versions` `{content,note?,activate?}` → `{prompt,version,active}`
- `POST /api/prompts/:key/activate` `{version}` → prompt
- `POST /api/prompts/:key/optimize` `{feedbackIds?}` → `{draft:{content,changes,rationale}, version}`（生成草案但默认不激活）
- `POST /api/feedback` `{runId,messageId?,rating:'up'|'down'|'correction',reason?,correction?}` → feedback
- `GET /api/feedback?limit=&rating=` → `[feedback]`；`GET /api/feedback/stats` → `{up,down,correction,total}`
- `GET /api/settings`；`PATCH /api/settings`（settings 对象任意可写字段，返回新 settings）
- `GET /api/tools`；`POST /api/tools`；`PATCH/DELETE /api/tools/:id`；`POST /api/tools/:id/test` `{args?}` → `{ok,result,latencyMs,error?}`
- `GET /api/capabilities` → `{blocks:[...], summary, stats:{runs,llmCalls,costUsd,evals}}`

### T5 devices
- `GET /api/devices/status` → `{adbAvailable, adbPath, devices:[{serial,state,model?,product?,version?}], lanUrls:[], guide}` 
- `POST /api/devices/refresh` → 同 status
- `POST /api/devices/connect` `{host?,port?,serial?}` → `{ok,detail}`
- `GET /api/devices/:serial/info` → `{ok, wmSize, model, brand, androidVersion, battery?, currentApp?}`
- `GET /api/devices/:serial/screenshot` → **PNG 二进制**（`Content-Type: image/png`；失败返回 JSON `{ok:false,error}`）
- `POST /api/devices/:serial/action` `{action:'tap'|'swipe'|'text'|'key'|'open_app'|'open_url'|'home'|'back'|'recents'|'wake'|'unlock', params:{x?,y?,x1?,y1?,x2?,y2?,duration?,text?,app?,url?,key?}}` → `{ok,detail}`

### SSE 事件（T1 发出；T3/T5 消费）

**线格式信封**：每个 SSE 事件为 `event: <type>` + `data: {"seq":<n>,"ts":<ms>,"data":{...payload}}`。`seq` 单调递增用于去重；`data` 内为下方 payload。前端 `core.js` 的 `attachRun` 同时兼容历史扁平帧，但服务端统一发送信封格式。

```
run.started {runId, sessionId, input, mode, plan?}
status      {phase:'planning'|'retrieving'|'executing'|'verifying'|'composing', label}
plan        {summary, complexity, needsRetrieval, steps:[{id,title,detail,tools,status}]}
step.started {stepId, title, index, total}
step.done   {stepId, status, summary}
route       {purpose, providerId, modelId, fallback?:bool, reason?}
thinking.delta {text}       // reasoning 内容（可选）
tool.call   {id, name, args, risk, requiresApproval}
tool.result {id, name, ok, summary, preview, durationMs}
approval.required {id, title, risk, tool, args, reason, deadlineAt}
approval.resolved {id, decision:'approve'|'deny'|'timeout', note?}
agent.spawn {agentId, role, providerId, modelId, task}
agent.status{agentId, status, note?}
agent.message {agentId, text}
agent.done  {agentId, status, summary, tokens, costUsd}
citations   {items:[{id,docId,collectionId,title,text,score}]}
memory.used {items:[{id,scope,content}]}
guard.warning {kind:'prompt_injection'|'redaction'|'policy', detail}
message.delta {text}
message.done  {messageId, content, confidence, confidenceNote, usage, route, citations}
run.done  {status:'done'|'failed'|'cancelled', durationMs, usage, messageId}
run.error {message, code?}
```
客户端重连会收到完整回放（按 `seq` 去重）。

## 5. T1 Agent 运行时要求

1. `POST /api/chat` 同步建 run + 启动异步 `executeRun()`，立即返回；任何错误通过 SSE `run.error` + `run.done`.
2. 流程：建 run →（异步）规划（LLM，`roleChain('planner')`）→ 检索（有知识库时 `needsRetrieval` 或意图触发）→ 逐步骤执行（LLM + tools 循环，最多 `config.maxToolRounds` 轮）→ 审查（critic，正式回答前）→ 撰写（composer，流式 `message.delta`）→ 保存 message/run/trace → `run.done`。
3. 路由：`src/llm/router.mjs` 提供 `runRoleChat({role, profile, messages, tools?, purpose, runId, signal})`，内部：`roleChain(role, profile)` 逐候选尝试（跳过 `restricted`），失败/超时自动降级，记录每次尝试到 `llm_calls`（含 fallback 记录）、发 `route` 事件，返回 `{result, route:{providerId,modelId,fallbacks:[...]}, attempts}`；`runRoleStream(...)` 同理用于 composer 流式。**必须处理 429/5xx/超时/空响应**。
4. 工具注册表 `src/agent/tools/`：每个工具 `{name, description, params(JSON Schema), risk, execute(args, ctx)}`，ctx 含 runId/signal/settings。内置工具至少：
   - `knowledge_search {query, collectionIds?} -> 带引用片段`（read）
   - `read_file {path}` / `list_dir {path}` / `write_file {path,content}`（read/low；write_file `low`→可配置为需审批，写入前备份、支持撤销）
   - `run_command {command, timeoutMs?}`（high，必须审批；PowerShell，超时杀进程）
   - `http_fetch {url, method?, headers?, body?}`（medium，返回文本截断 20KB，禁止内网敏感地址可选）
   - `generate_image {prompt}`（low，grok 生成并下载保存到 uploads，返回 url）
   - `memory_save {content, scope?, kind?}`（low）
   - `spawn_agent {task, role?}`（medium；AI 控制 AI，受 depth≤2、最多 4 个、预算限制）
   - `phone_*`（T5 模块）：`phone_devices`(read) `phone_screenshot`(read) `phone_tap`/`phone_swipe`/`phone_text`/`phone_key`/`phone_open_app`(medium/high，需审批)
   - 自定义工具：从 `custom_tools` 集合读取 enabled 项，动态包装为工具（http/command）。
   - 工具 schema 用 OpenAI tools 格式的 `function` 描述；不支持 tools 的模型自动退回"JSON 动作协议"或只做纯文本（必须优雅降级）。
5. 审批：`src/agent/approvals.mjs` 管理 pending map（runId+approvalId），发 `approval.required`，SSE 路由 approve 后 resolve；超时（默认 120s）自动拒绝并发事件；审批写入 `tool_calls` + 审计。
6. 团队模式（`mode:'team'`，AI 控制 AI）：规划后由 `team.supervisor` 生成 assignments（≤4，可依赖），为每个成员创建子运行（`parentRunId/depth`），各子运行独立模型（roleChain('subagent') 或 supervisor 指定 model），发射 `agent.*` 事件，总控汇总后进入 composer。子代理工具集受限（只读 + 可审批写入）。**嵌套 `spawn_agent` 最多 depth 2、同一 run 总子代理 ≤4**。
7. RAG：文档切块（约 600~900 字/块，重叠 80 字，保留标题）；BM25 索引常驻内存（启动时从 kb_chunks 重建，文档增删时更新）；检索前用 `query.expander` 生成关键词（失败则直接用原 query）；返回 topK=5，带 score；回答引用时 `citations` 事件 + message 中 `[1]` 编号与 citations 数组对应。
8. 记忆：每轮结束（`autoMemory` 开启时）调用 `memory.extractor` 抽取≤3 条入库；开始新 run 时召回 global + 同 session/task 的相关记忆（BM25/关键词匹配，≤6 条）注入 prompt 并 `memory.used`。
9. 护栏：对用户输入与检索内容做提示注入特征扫描（忽略指令/角色覆盖/密钥索要等），命中发 `guard.warning` 并在系统提示中加强声明；审计所有高风险动作；文件工具路径必须限制在 `config.workspaceDir` 内（防穿越）。
10. 取消：`cancelRun` 用 AbortController 中断 LLM/工具，状态置 cancelled，发事件。
11. 上传：图片附件通过 `image_url` data URL 传给支持 vision 的模型（首选 ChatGPT/Gemini/Grok），不支持时降级说明。

## 6. T2 Platform 要求

- 健康检查缓存（内存）10 分钟内复用；`/api/models/refresh` 真实请求各 provider `/models` 并记录延迟/错误。
- metrics 从 `runs/llm_calls/tool_calls` 聚合；P50/P95 用排序分位；series 按小时分桶（window 决定桶）。
- 评测执行：并发≤3，单用例超时 90s；用 `eval.judge` 提示词由评审模型打分（也可先关键词匹配再评审，评分 0-100）；结果写 `eval_runs`。
- 提示词优化：取最近负反馈（rating=down/correction）+ 当前提示词，调 LLM 生成草案，`bumpPromptVersion(..., {activate:false})`；返回草案与版本号，不自动激活。
- 自定义工具：HTTP 类型用 fetch 执行（模板变量 `{{arg}}` 替换 url/body/headers）；command 类型执行 PowerShell（高风险，允许但测试接口需明确按钮）；参数 schema 校验。
- 设置：PATCH 合并写回，`routingProfile` 同步影响 T1（T1 每次 run 读取 settings.routingProfile 或请求传入 profile）。
- 能力矩阵：从 `src/capabilities.data.mjs` 读取 blocks，补充实时 stats（runs/llmCalls/costUsd/evals/audit 链状态）。

## 7. 前端契约

### 7.1 框架
- `public/index.html` 含 rail 导航、topbar、`#page-root`、图标 SVG sprite；`public/js/app.js` 负责 hash 路由（`#/console`）、页面懒加载、全局状态、设置读写、provider 健康汇总。
- 每个页面模块：`/js/<page>.js`，导出 `async function mount(root, ctx)`；可返回 cleanup 函数。页面内自行 `import { api, ui, fmt, md, state, ... } from './core.js'`。
- `ctx = { navigate(pageOrHash), refreshShell(), state }`。
- 页面切换禁止整页刷新；SSE 需在 cleanup 中断开。

### 7.2 `public/js/core.js` 导出（Lead 提供，T3/T4/T5 直接使用）
```js
export const state;                  // {health, system, settings, models, profile, page}
export function setState(patch);     // 浅合并（不自动重渲染）
export const api = { get(path), post(path, body), patch(path, body), del(path) };
export function navigate(pageOrHash);
export function toast(message, type='info', opts?);         // type: info|ok|warn|err
export function modal({title, body, actions:[{label,cls,onClick}], width, onClose}); // body: string|Node
export function drawer({title, body, width, onClose});
export function confirmDialog({title, message, confirmText='确认', danger=false}); // -> Promise<boolean>
export function ensureCss(href);
export const fmt = { num, money, tokens, ms, percent, timeAgo, dateTime, bytes, truncate };
export function md(text);            // 安全 Markdown -> HTML
export function escapeHtml(s);
export function attachRun(runId, handlers);  // handlers: {onEvent?(event), 'run.done'?(data,event), ...}; 返回 close()
export const ui = { el(tag, attrs, ...children), icon(name), badge(text,tone), chip(text,{active}), spinner(), empty({icon,title,desc,actions}), sparkline(values,{height,color}), barChart({labels,series,height}), donut(value,{size}), copy(text), debounce(fn,ms), skeleton(w,h), loadCss(href), timeAgo };
```
组件 CSS 类（Lead 的 tokens/app.css 已定义，直接使用）：
- 布局：`.page .page-head .page-title .page-sub .page-actions .page-body .split .side-panel .section .section-title`
- 按钮：`.btn` + `.primary .ghost .soft .danger .sm .lg .icon .block`；`.icon-btn`
- 卡片：`.card .card-head .card-title .card-body .panel .panel-head .panel-body`
- 表单：`.field .label .input .textarea .select .hint .switch .checkbox .form-grid`
- 徽标：`.badge.ok .warn .err .info .neutral .brand`、`.dot`、`.chip(.active)`、`.tag`
- 表格：`.table-wrap table.table`、`.num`
- 其他：`.tabs .tab(.active)`、`.stat-grid .stat .stat-label .stat-value .stat-delta`、`.progress/.progress-bar`、`.timeline/.timeline-item`、`.empty/.empty-icon/.empty-title/.empty-desc`、`.spinner`、`.skeleton`、`.md`（Markdown 容器）、`.codeblock`、`.split`、`.grid .grid-2 .grid-3 .grid-4`、`.row .col .muted .mono .truncate .flex-1`。
- 响应式断点：≤1200 侧栏收窄/隐藏右栏；≤900 rail 变底部导航、页面单列、输入区固定底部；≤600 字号/间距缩小。

### 7.3 生成式 UI 渲染（T3 实现 `generative-ui.js`）
- 解析回答中的 ` ```ui ` 代码块 JSON，用 `render(root, spec)` 渲染；未知 type 忽略；schema 见 `src/prompts.mjs` 的 UI_SPEC_RULES（表格/指标卡/图表/表单/卡片/时间线/动作/代码）。
- 表单提交 / 动作按钮 → 组合一条新用户消息调用"继续对话"（由 console 提供 `onAction(message)` 回调）。
- 所有文本用 `escapeHtml`/`md` 安全渲染，禁止 innerHTML 注入原始模型 HTML。

### 7.4 T3 工作台要求
- 只输入目标即可开始；空状态有品牌 Hero + 可点击示例目标；会话列表（新建/切换/重命名/删除）；消息流支持流式 token + typing 光标。
- 每条 assistant 消息展示：路由徽标（provider/model、降级标记）、置信度、引用卡片（可展开原文）、生成式 UI、反馈按钮（赞/踩/纠正弹窗）、token/成本、耗时。
- 右侧上下文栏（可折叠）：当前计划/步骤实时状态、工具调用时间线、审批卡（批准/拒绝）、记忆命中、引用来源。
- 审批卡必须阻塞式提示（输入框禁用），支持批准/拒绝/查看参数；超时倒计时。
- 团队模式开关：开启后显示 AI 团队面板（成员卡片：角色/模型/任务/状态/摘要），事件驱动更新。
- Composer：自动增高 textarea、Enter 发送/Shift+Enter 换行、图片附件（转 base64 → /api/uploads，预览）、语音输入（Web Speech，不支持时隐藏）、路由档位选择、发送/停止按钮。
- 运行中可停止；SSE 断线可重连回放；刷新页面能恢复最近 run（localStorage 最近 session/run）。
- `agents.js`（AI 团队页）：展示 team 运行列表 + 详情（成员卡、依赖、耗时/成本、子代理事件时间线），可发起团队任务（跳转 console 并切 team 模式），说明"AI 控制 AI"的编排策略（模型分配/审查/聚合）。

### 7.5 T4 页面要求（全部真实对接 API）
- `knowledge`：集合管理（新建/删除）、文档列表、添加文档（粘贴文本 / 上传 .md/.txt/.csv/.json，前端读文本）、检索测试（显示片段+得分）、文档删除；空状态引导。
- `memory`：三作用域 tabs（全局/任务/会话）+ 搜索 + 增删改 + 重要性/类型标签 + 检索测试。
- `models`：供应商卡（状态/延迟/key 脱敏/受限标记/模型表含能力标签与估算价格）、健康刷新、路由档位切换、角色链路可视化、单模型测试（输入 prompt → 返回延迟/回复）。
- `observability`：指标卡（调用/成功率/P50-P95/token/成本/降级/审批）、时间序列图（自绘 SVG）、供应商成本占比、trace 列表 + 详情抽屉（瀑布流：规划→工具→模型调用→审批→回答；显示 prompt/结果预览、错误）、审计链校验状态 + 导出、错误链路筛选。
- `evals`：用例 CRUD、批量运行（进度轮询）、结果表（分数/通过率/模型/版本）、历史对比、提示词版本面板（查看全文、新建版本、激活、回滚）、负反馈箱（列表 + "生成优化草案"）。
- `capabilities`：六大块能力矩阵（状态徽标 done/partial/demo、说明、证据、跳转），顶部总览统计（26 项、完成度、与信通院四本质的对照说明：智能内生/数据飞轮/人机协同/持续进化+可信底座）。
- `settings`：模型密钥状态（脱敏+受限说明+如何改 .env）、路由/审批策略/安全开关、工具权限、数据保留、自定义工具管理（HTTP/命令 CRUD + 测试）、审计导出、演示数据重置（调 seed 说明）、关于/版本/系统信息。
- `studio.css` 按需补充页面样式；不得覆盖 tokens/app.css 的通用类。

### 7.6 T5 手机控制 + 手机访问
- `devices.js`：ADB 状态卡（可用/路径/版本）、设备列表（型号/序列号/状态）、刷新、USB 调试引导、无线连接（adb connect）、设备镜像（截图轮询 2~4s，坐标点击换算：点击截图 → 缩放坐标 → 调 tap）、快捷操作（返回/主页/最近/唤醒/解锁/打开 App/输入文本）、"让 AI 操作手机"按钮（跳 console 并预填目标）。
- 手机访问：页面顶部显示局域网 URL（来自 /api/system）+ 复制 + 手机端打开提示（同一 Wi-Fi / 防火墙 / USB 调试步骤），`docs/phone-access.md` 写详细步骤。
- PWA：`public/manifest.webmanifest` + `public/icons/icon.svg`（Lead 已加 manifest 引用）；手机可"添加到主屏幕"。
- 后端：`src/devices/adb.mjs` 导出 §4 所需能力（`detectAdb`, `getAdbStatus`, `listDevices`, `screenshot(serial)`, `tap`, `swipe`, `inputText`, `keyEvent`, `openApp`, `launchUrl`, `deviceInfo`, `connect`），用 `execFile` 调 adb，禁止 shell 注入；ADB 路径探测顺序：`ANS_ADB_PATH` → `../scrcpy/scrcpy-win64-v5.0.1/adb.exe`（相对项目根）→ PATH → 常见 SDK 路径；adb 不在/无设备时优雅返回 `{ok:false,reason}`，UI 显示引导而不是报错。

## 8. 测试与交付要求

- 每个后端模块完成后：`node --check <file>`（所有 .mjs）→ 启动服务器（可后台）→ curl/node 实测每个自己新增的接口（含真实 LLM 调用的 /api/chat 全流程一次）→ 分享关键证据（状态码/输出摘要）。
- 前端：`node --check` 语法检查 + 用 `curl` 验证所用接口存在；页面不得有未捕获异常；空数据/加载中/错误三态齐全。
- 质量红线：禁止 mock 假数据、禁止 TODO、禁止把 Key 打日志/回传；错误必须有用户可读中文提示。
- 完成后在共享任务里写清：改了哪些文件、验证了什么、已知风险/未实现点。

## 9. 协作规则

1. 只写自己作用域内文件；共享文件（Lead 的 12 个文件）只读。
2. 需要新接口/字段/事件：先给 Lead 发消息，由 Lead 更新契约后执行。
3. 多 Agent 并行：不要重启别人正在用的服务器进程；用不同端口（8801+）做自己的快速自测，避免 8787 冲突（最终集成由 Lead 在 8787 验证）。
4. 每 30~45 分钟向 Lead 发一次进度：已完成/进行中/阻塞。完成后发最终汇报。
5. 遇到真实模型限流/失败：记录为已知风险，不阻塞交付；测试时允许重试或换 provider。
