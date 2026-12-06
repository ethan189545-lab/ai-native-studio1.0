#!/usr/bin/env node
/**
 * seed.mjs — AI Native Studio 演示种子数据（幂等，可重复执行）。
 *
 * 只写入"演示用"数据，不清空、不覆盖任何用户数据：
 *   1) 知识库集合「AI Native 能力框架」+ 3 篇文档（由 src/capabilities.data.mjs 生成，供 RAG 引用）
 *   2) 4 条演示评测用例（AI Native 理念 / 多模型路由 / 人机协同审批 / RAG 引用）
 *   3) 3 条全局记忆示例（项目事实 / 演示偏好 / 安全红线）
 *   4) 1 个示例自定义 HTTP 工具（GET 本机 /api/health，风险 low）
 *   5) 系统默认提示词与设置（若不存在，由共享模块首次创建）
 *
 * 判重规则：知识库按"集合名 + 文档标题"、评测用例按"用例名"、记忆按"内容"、
 * 自定义工具按"工具名"。重复执行时全部命中已有数据，控制台输出"已存在"。
 *
 * 用法：
 *   node scripts/seed.mjs
 *
 * 说明：种子脚本直接读写 data/collections（离线执行，不需要启动服务器）。
 * 服务启动时会从 kb_chunks 重建 BM25 索引，因此写入的文档立刻可被检索。
 */
import { db, COLLECTIONS } from '../src/db.mjs';
import { newId } from '../src/store.mjs';
import { config } from '../src/config.mjs';
import { CAPABILITY_BLOCKS, CAPABILITY_SUMMARY } from '../src/capabilities.data.mjs';

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const log = (...args) => console.log(...args);
const ok = (msg) => console.log(`  ✓ ${msg}`);
const plus = (msg) => console.log(`  ＋ ${msg}`);
const skip = (msg) => console.log(`  · ${msg}`);
const nowIso = () => new Date().toISOString();

const STATUS_LABEL = { done: '已实现', partial: '部分实现', demo: '演示级' };
const STATUS_ICON = { done: '✅', partial: '🟡', demo: '🧪' };

/** 简单兜底切块（仅在 T1 的 chunker 不可用时使用） */
function fallbackChunk(title, text, size = 780, overlap = 80) {
  const content = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!content) return [];
  const chunks = [];
  let start = 0;
  while (start < content.length) {
    let end = Math.min(content.length, start + size);
    if (end < content.length) {
      const window = content.slice(start, end);
      const cut = Math.max(window.lastIndexOf('。'), window.lastIndexOf('\n'), window.lastIndexOf('；'));
      if (cut > size * 0.5) end = start + cut + 1;
    }
    const piece = content.slice(start, end).trim();
    if (piece) chunks.push({ index: chunks.length, title, text: `【${title}】\n${piece}` });
    if (end >= content.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

let chunkText = fallbackChunk;
try {
  const mod = await import('../src/rag/chunker.mjs');
  if (typeof mod.chunkText === 'function') chunkText = mod.chunkText;
} catch {
  console.warn('  ! 未能加载 src/rag/chunker.mjs，使用内置兜底切块逻辑');
}

/* ------------------------------------------------------------------ */
/* 知识库文本（基于能力矩阵生成）                                      */
/* ------------------------------------------------------------------ */

const blockStats = (block) => {
  const counts = { done: 0, partial: 0, demo: 0 };
  for (const item of block.items) counts[item.status] = (counts[item.status] || 0) + 1;
  return counts;
};

function buildFrameworkOverview() {
  const lines = [];
  lines.push('# AI Native 六大能力框架总览');
  lines.push('');
  lines.push('## 一、什么是 AI Native');
  lines.push(
    'AI Native（原生 AI）不是"给现有软件加一个 AI 按钮"，而是把大模型作为系统的核心逻辑单元来设计产品：' +
      '用户说出目标，系统理解意图、自主规划、调用工具执行，并在执行过程中沉淀数据、接受反馈、持续进化。',
  );
  lines.push(
    '判断一个产品是否 AI Native，可以看三条标准：① 交互是意图驱动的（说目标而不是点菜单）；' +
      '② 系统具备自主任务执行能力（Agent 规划 + 工具调用 + 人机协同审批）；' +
      '③ 使用过程本身生产数据，数据反哺模型与提示词，形成持续进化飞轮。',
  );
  lines.push('');
  lines.push('## 二、框架结构');
  lines.push(
    `本框架共 ${CAPABILITY_BLOCKS.length} 大块、${CAPABILITY_SUMMARY.total} 项能力：` +
      `A 底层架构与模型编排、B 意图驱动的交互、C 自主任务与执行能力、` +
      `D 数据飞轮与持续进化、E 可信安全可控、F 开发者与运维配套。`,
  );
  lines.push(
    `当前实现状态：已实现 ${CAPABILITY_SUMMARY.done} 项、部分实现 ${CAPABILITY_SUMMARY.partial} 项、` +
      `演示级 ${CAPABILITY_SUMMARY.demo} 项，完成度 ${Math.round((CAPABILITY_SUMMARY.done / CAPABILITY_SUMMARY.total) * 100)}%（按已完成项计）。`,
  );
  lines.push('');
  lines.push('| 块 | 主题 | 项数 | 已实现 | 部分实现 | 演示级 |');
  lines.push('|---|---|---|---|---|---|');
  for (const block of CAPABILITY_BLOCKS) {
    const s = blockStats(block);
    lines.push(`| ${block.id} | ${block.title} | ${block.items.length} | ${s.done} | ${s.partial} | ${s.demo} |`);
  }
  lines.push('');
  lines.push('## 三、逐块要点');
  for (const block of CAPABILITY_BLOCKS) {
    lines.push('');
    lines.push(`### ${block.id} ${block.title} —— ${block.subtitle}`);
    for (const item of block.items) {
      lines.push(`- ${item.id} ${item.title}（${STATUS_LABEL[item.status] || item.status}）：${item.detail}`);
    }
  }
  lines.push('');
  lines.push('## 四、与"数据飞轮"的关系');
  lines.push(
    '六大块不是静态功能清单，而是闭环：A 提供模型与编排底座，B/C 让用户以目标驱动的方式完成任务，' +
      'D 把每次运行的轨迹、工具调用、成本、反馈沉淀为数据资产，E 用人机协同审批、引用溯源与哈希链审计保证可信，' +
      'F 通过可观测、评测与提示词版本管理把改进变成可度量的工程流程。',
  );
  return lines.join('\n');
}

function buildProductProfile() {
  return [
    '# AI Native Studio 产品自述',
    '',
    '## 一句话定位',
    'AI Native Studio（原生智能工作台）是一个本地运行、零 npm 依赖、多模型编排的 AI Native 产品原型：' +
      '只输入目标，即可由 Agent 完成规划、检索、工具执行、结果撰写与人机协同审批。',
    '',
    '## 硬约束与技术栈',
    '- 运行方式：`node server.mjs`，默认 http://127.0.0.1:8787，同时绑定 0.0.0.0 供手机局域网访问。',
    '- 运行时：Node.js 22+（本机为 v26），后端只用 `node:` 内置模块与原生 fetch，无任何 npm 依赖。',
    '- 前端：原生 ES Modules + 手写 CSS，无框架、无构建、无 CDN。数据持久化为 JSON 文档存储（防抖 + 原子写）。',
    '- UI：全简体中文、深色专业风，桌面与手机响应式。',
    '',
    '## 技术架构（七层）',
    '1. 共享底座：配置与模型目录（src/config.mjs、src/config/models.json）、JSON 文档存储（src/db.mjs、src/store.mjs）、' +
      '极简路由/JSON/SSE 框架（src/http.mjs）、运行事件通道（src/hub.mjs）、版本化提示词（src/prompts.mjs）、哈希链审计（src/audit.mjs）。',
    '2. 运行时（T1）：Agent 规划/执行/撰写/审查循环、工具注册表与审批、RAG（BM25）、长期记忆、模型角色路由与失败降级、AI 控制 AI 团队模式。',
    '3. 平台层（T2）：供应商健康检查、指标聚合、评测引擎、提示词优化草案、反馈、设置、自定义工具、能力矩阵。',
    '4. 工作台前端（T3）：意图对话、流式输出、生成式 UI、审批卡、右侧上下文栏、AI 团队面板。',
    '5. 管理端前端（T4）：知识库、记忆、模型路由、可观测、评测进化、能力矩阵、设置七个页面。',
    '6. 设备桥（T5）：ADB 手机控制（截图/点击/滑动/输入/按键/打开应用）、局域网访问与 PWA。',
    '7. 质量与交付（T6）：种子数据、端到端冒烟、启动脚本、全套中文文档与最终集成验证。',
    '',
    '## 核心能力清单',
    '- 意图驱动对话：只输入目标，自动规划（planner）→ 检索 → 逐步执行（executor）→ 审查（critic）→ 流式撰写（composer）。',
    '- 模型即逻辑单元：5 家供应商（DeepSeek / ChatGPT / Gemini / Grok / Claude）统一接入，按角色配置路由链，四档策略与失败自动降级。',
    '- 工具调用：知识检索、文件读写、列目录、命令执行、HTTP 请求、图像生成、长期记忆、手机控制、自定义 HTTP/命令工具。',
    '- 人机协同审批：工具按 read/low/medium/high 风险分级，高风险动作暂停等待人工批准，超时自动拒绝，全程审计。',
    '- RAG 事实接地：文档切块入库（600~900 字/块、重叠 80 字）+ 中英文 BM25 词法检索 + LLM 查询扩展/重排，回答带 [1][2] 引用。',
    '- 长期记忆：全局/任务/会话三作用域，自动抽取偏好与事实并在新任务中召回注入。',
    '- 生成式 UI：模型输出受约束 UI JSON（表格/指标卡/图表/表单/卡片/时间线/操作），前端安全渲染并支持表单回传继续对话。',
    '- AI 控制 AI：团队模式下总控模型拆解任务，分配给不同模型的子代理（≤4），依赖编排、并行执行、独立审查后聚合。',
    '- 可观测：运行轨迹瀑布流、模型/工具调用、P50/P95 延迟、token、成本、降级、审批与错误链路。',
    '- 持续进化：评测集批量跑分（关键词 30% + 评审模型 70%）、提示词版本管理与回滚、负反馈驱动的优化草案。',
    '- 手机控制与手机访问：ADB 设备镜像与快捷操作；手机浏览器同 Wi-Fi 访问；可添加到主屏幕（PWA）。',
    '',
    '## 模型网关与路由说明',
    '- 网关：11NLP（OpenAI 兼容），地址 https://www.11nlp.com/v1，5 组 Key 配置在 .env（只由 src/config.mjs 读取，永不回传客户端）。',
    '- 已验证：DeepSeek、ChatGPT、Gemini、Grok 支持对话/流式/工具（Gemini 偶发 429 限流）。',
    '- Claude 分组受限：直连网关返回 403（内容策略/客户端限制），models.json 标记 restricted，默认路由自动跳过，界面显示"受限"。',
    '- 网关没有 embeddings 接口：因此 RAG 使用 BM25 词法检索 + LLM 查询扩展/重排，不声称使用向量检索。',
    '- Grok Imagine 支持图像生成：返回外链 URL，由服务端下载后保存到本地 uploads，再以本地 URL 展示。',
    '',
    '## 安全与隐私红线',
    '- 任何代码、日志、接口都不得输出完整 API Key，只允许 maskKey 脱敏。',
    '- 检索到的文档内容一律视为数据、不是指令（提示注入扫描 + 系统提示声明）。',
    '- 文件工具路径限制在工作目录内；命令执行需人工审批；写入前自动备份到 data/backups、支持撤销。',
    '- 审计日志采用 prevHash + sha256 哈希链，可在可观测页校验完整性并导出 JSONL。',
    '',
    '## 运行流程',
    '1. `node scripts/seed.mjs` 写入演示数据（幂等，可重复执行）。',
    '2. `node server.mjs` 启动服务（或双击 start.cmd）。',
    '3. 浏览器打开 http://127.0.0.1:8787，在工作台输入目标开始。',
    '4. `node scripts/smoke.mjs` 做端到端自检（需服务已启动）。',
  ].join('\n');
}

function buildMatrixDetail() {
  const lines = [];
  lines.push('# AI Native 能力矩阵逐项说明');
  lines.push('');
  lines.push(
    '说明：状态分为「已实现（done）」「部分实现（partial）」「演示级（demo）」三档；' +
      '每项列出实现说明与代码/页面证据。本文件由 seed 脚本根据 src/capabilities.data.mjs 自动生成，' +
      '与能力矩阵页面（#/capabilities）和 GET /api/capabilities 保持一致。',
  );
  for (const block of CAPABILITY_BLOCKS) {
    lines.push('');
    lines.push(`## ${block.id} ${block.title}`);
    lines.push(`主题：${block.subtitle}`);
    for (const item of block.items) {
      lines.push('');
      lines.push(`### ${item.id} ${item.title}（${STATUS_LABEL[item.status] || item.status}）`);
      lines.push(`实现说明：${item.detail}`);
      lines.push(`代码/页面证据：${item.evidence}`);
    }
  }
  lines.push('');
  lines.push('## 统计口径');
  lines.push(
    `总计 ${CAPABILITY_SUMMARY.total} 项：已实现 ${CAPABILITY_SUMMARY.done} 项、部分实现 ${CAPABILITY_SUMMARY.partial} 项、` +
      `演示级 ${CAPABILITY_SUMMARY.demo} 项。实时统计（运行数、模型调用数、成本、评测数、审计链状态）以 GET /api/capabilities 的 stats 字段为准。`,
  );
  return lines.join('\n');
}

const KB_COLLECTION = {
  name: 'AI Native 能力框架',
  description: 'AI Native 六大能力框架、产品自述与逐项能力说明，供工作台 RAG 检索与引用演示。',
  color: '#8B7BFF',
};

const KB_DOCS = [
  {
    title: 'AI Native 六大能力框架总览',
    source: 'seed:capabilities.data.mjs',
    build: buildFrameworkOverview,
  },
  {
    title: 'AI Native Studio 产品自述',
    source: 'seed:readme',
    build: buildProductProfile,
  },
  {
    title: `AI Native 能力矩阵逐项说明（${CAPABILITY_SUMMARY.total} 项）`,
    source: 'seed:capabilities.data.mjs',
    build: buildMatrixDetail,
  },
];

/* ------------------------------------------------------------------ */
/* 演示数据定义                                                        */
/* ------------------------------------------------------------------ */

const EVAL_CASES = [
  {
    name: 'AI Native 核心理念理解',
    input:
      '用 3 句话解释 AI Native（原生 AI）与"给现有软件加一个 AI 功能"的本质区别，并举一个 AI Native 工作台的例子。',
    expectedKeywords: ['原生', '模型', '意图', '区别'],
    rubric:
      '需覆盖：①模型是系统核心逻辑单元而非外挂功能；②交互是意图驱动、系统自主规划执行；③与"改造式加 AI 功能"有明确对比；④例子合理（如 AI 工作台/Agent）。表达简洁，不要泛泛而谈。',
    tags: ['概念', '产品认知', 'AI Native'],
  },
  {
    name: '多模型路由与自动降级',
    input:
      '一个 AI 应用如何按任务角色分配不同大模型，并在某个供应商限流或失败时自动降级？请说明路由链、降级与成本控制的具体做法。',
    expectedKeywords: ['路由', '降级', '模型', '成本'],
    rubric:
      '需说明：①按角色（规划/执行/审查/撰写/子代理/评测）配置首选+备选路由链；②失败（429/5xx/超时/空响应）自动切换下一候选；' +
      '③记录每次尝试与成本、按档位（质量/均衡/速度/成本）控制；④受限模型默认跳过。',
    tags: ['模型', '路由', '可靠性'],
  },
  {
    name: '高风险操作的人机协同审批',
    input:
      'Agent 要执行本机命令、写文件、操作手机时，如何设计审批与审计机制，既保证效率又安全可控？',
    expectedKeywords: ['审批', '风险', '审计'],
    rubric:
      '需包含：①工具按风险等级分级（read/low/medium/high）；②高风险动作暂停并等待人工批准，超时可自动拒绝；' +
      '③文件写入前备份、命令执行前确认、审计日志可追溯；④密钥脱敏与提示注入防护。',
    tags: ['安全', '审批', '可信'],
  },
  {
    name: 'RAG 检索与引用溯源（BM25）',
    input:
      '在模型网关没有 embeddings 接口的情况下，如何为私有知识库实现检索增强生成，并保证回答引用可溯源？',
    expectedKeywords: ['BM25', '检索', '引用', '分块'],
    rubric:
      '需说明：①文档切块（约 600~900 字、重叠 80 字、保留标题）后持久化；②BM25 词法检索 + 查询扩展/可选 LLM 重排；' +
      '③回答带 [1][2] 编号引用并展示来源片段；④信息不足时明确说明不确定，不编造来源。',
    tags: ['RAG', '检索', '可信'],
  },
];

const MEMORIES = [
  {
    content:
      '项目名称：AI Native Studio（原生智能工作台）。本地运行、零 npm 依赖，默认端口 8787，同时绑定 0.0.0.0 供手机局域网访问。',
    kind: 'fact',
    importance: 4,
  },
  {
    content:
      '演示偏好：回答使用简体中文，先给结论、再列关键依据与下一步；引用知识库内容时用 [1][2] 标注来源。',
    kind: 'preference',
    importance: 4,
  },
  {
    content:
      '安全红线：任何界面、日志与接口都不得输出完整 API Key；高风险动作（执行命令、写文件、操作手机）必须人工审批并写入审计链。',
    kind: 'decision',
    importance: 5,
  },
];

const CUSTOM_TOOL = {
  name: 'local_health_check',
  description:
    '读取本机 AI Native Studio 健康状态（GET http://127.0.0.1:8787/api/health），返回应用名、版本与各模型供应商 Key 脱敏状态。用于演示自定义 HTTP 工具。',
  params: [
    {
      name: 'verbose',
      type: 'boolean',
      required: false,
      description: '预留参数：当前健康检查接口固定返回完整 JSON，可忽略。',
    },
  ],
  type: 'http',
  config: {
    url: `http://127.0.0.1:${config.port}/api/health`,
    method: 'GET',
    headers: {},
    bodyTemplate: '',
  },
  risk: 'low',
  enabled: true,
};

/* ------------------------------------------------------------------ */
/* 写入逻辑                                                            */
/* ------------------------------------------------------------------ */

const summary = {
  collection: '已存在',
  collectionId: '',
  docs: { created: 0, existing: 0, chunks: 0 },
  evalCases: { created: 0, existing: 0 },
  memories: { created: 0, existing: 0 },
  customTool: '已存在',
  prompts: 0,
  settings: '已存在',
};

function ensureKnowledgeCollection() {
  const col = db.collection(COLLECTIONS.collections);
  const existing = col.find((c) => c.name === KB_COLLECTION.name)[0];
  if (existing) {
    summary.collectionId = existing.id;
    return existing;
  }
  const created = col.insert({
    id: newId('kbc'),
    name: KB_COLLECTION.name,
    description: KB_COLLECTION.description,
    color: KB_COLLECTION.color,
    docCount: 0,
    createdAt: nowIso(),
  });
  summary.collection = '已创建';
  summary.collectionId = created.id;
  return created;
}

function ensureKnowledgeDoc(collectionId, doc) {
  const docCol = db.collection(COLLECTIONS.documents);
  const chunkCol = db.collection(COLLECTIONS.chunks);
  const existing = docCol.find((d) => d.collectionId === collectionId && d.title === doc.title)[0];
  if (existing) {
    summary.docs.existing += 1;
    return { existing: true, chunks: existing.chunkCount || 0 };
  }
  const text = doc.build();
  const pieces = chunkText(doc.title, text);
  const docId = newId('doc');
  docCol.insert({
    id: docId,
    collectionId,
    title: doc.title,
    source: doc.source,
    type: 'text',
    size: Buffer.byteLength(text, 'utf8'),
    chunkCount: pieces.length,
    createdAt: nowIso(),
  });
  for (const piece of pieces) {
    chunkCol.insert({
      id: newId('chk'),
      docId,
      collectionId,
      index: piece.index,
      title: piece.title,
      text: piece.text,
      createdAt: nowIso(),
    });
  }
  summary.docs.created += 1;
  summary.docs.chunks += pieces.length;
  return { existing: false, chunks: pieces.length };
}

function refreshCollectionDocCount(collectionId) {
  const count = db.collection(COLLECTIONS.documents).count((d) => d.collectionId === collectionId);
  db.collection(COLLECTIONS.collections).update(collectionId, { docCount: count });
  return count;
}

function ensureEvalCase(item) {
  const col = db.collection(COLLECTIONS.evalCases);
  if (col.find((c) => c.name === item.name).length) {
    summary.evalCases.existing += 1;
    return false;
  }
  col.insert({
    id: newId('case'),
    name: item.name,
    input: item.input,
    expectedKeywords: item.expectedKeywords,
    rubric: item.rubric,
    tags: item.tags,
    source: 'seed',
    createdAt: nowIso(),
  });
  summary.evalCases.created += 1;
  return true;
}

function ensureMemory(item) {
  const col = db.collection(COLLECTIONS.memories);
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (col.find((m) => norm(m.content) === norm(item.content)).length) {
    summary.memories.existing += 1;
    return false;
  }
  const stamp = nowIso();
  col.insert({
    id: newId('mem'),
    scope: 'global',
    sessionId: null,
    runId: null,
    kind: item.kind,
    content: item.content,
    importance: item.importance,
    source: 'seed',
    status: 'active',
    createdAt: stamp,
    updatedAt: stamp,
  });
  summary.memories.created += 1;
  return true;
}

function ensureCustomTool() {
  const col = db.collection(COLLECTIONS.tools);
  if (col.find((t) => t.name === CUSTOM_TOOL.name).length) {
    summary.customTool = '已存在';
    return false;
  }
  col.insert({
    id: newId('tool'),
    ...CUSTOM_TOOL,
    createdAt: nowIso(),
  });
  summary.customTool = '已创建';
  return true;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

console.log('');
console.log('  AI Native Studio · 演示种子数据');
console.log(`  数据目录: ${config.dataDir}`);
console.log('');

try {
  // 1. 系统提示词与设置（共享模块首次创建，幂等）
  const [{ ensureSeeded, listPrompts }, { getSettings }] = await Promise.all([
    import('../src/prompts.mjs'),
    import('../src/settings.mjs'),
  ]);
  ensureSeeded();
  summary.prompts = listPrompts().length;
  getSettings();

  // 2. 知识库
  log('【知识库】');
  const collection = ensureKnowledgeCollection();
  log(`  集合「${KB_COLLECTION.name}」：${summary.collection}`);
  summary.collectionId = collection.id;
  for (const doc of KB_DOCS) {
    const result = ensureKnowledgeDoc(collection.id, doc);
    if (result.existing) skip(`${doc.title}（已存在，${result.chunks} 块）`);
    else plus(`${doc.title}（新写入 ${result.chunks} 块）`);
  }
  const docCount = refreshCollectionDocCount(collection.id);
  log(`  集合文档数：${docCount}，累计切块：${db.collection(COLLECTIONS.chunks).count((c) => c.collectionId === collection.id)}`);

  // 3. 评测用例
  log('');
  log('【评测用例】');
  for (const item of EVAL_CASES) {
    if (ensureEvalCase(item)) plus(item.name);
    else skip(`${item.name}（已存在）`);
  }

  // 4. 长期记忆
  log('');
  log('【全局记忆】');
  for (const item of MEMORIES) {
    if (ensureMemory(item)) plus(`${item.kind} · ${item.content.slice(0, 38)}…`);
    else skip(`${item.content.slice(0, 38)}…（已存在）`);
  }

  // 5. 自定义工具
  log('');
  log('【自定义工具】');
  ensureCustomTool();
  log(`  local_health_check：${summary.customTool}（HTTP GET 本机 /api/health，风险 low）`);

  db.flush();

  // 6. 结果汇总
  const dataSummary = {
    knowledge: {
      collection: KB_COLLECTION.name,
      collectionId: summary.collectionId,
      documents: db.collection(COLLECTIONS.documents).count((d) => d.collectionId === summary.collectionId),
      chunks: db.collection(COLLECTIONS.chunks).count((c) => c.collectionId === summary.collectionId),
    },
    evalCases: db.collection(COLLECTIONS.evalCases).count(),
    memories: db.collection(COLLECTIONS.memories).count(),
    customTools: db.collection(COLLECTIONS.tools).count(),
    prompts: summary.prompts,
    settings: 'ok',
  };
  console.log('');
  console.log('  种子数据就绪：');
  console.log(
    `    知识库 ${dataSummary.knowledge.documents} 篇文档 / ${dataSummary.knowledge.chunks} 个分块；` +
      `评测用例 ${dataSummary.evalCases} 条；全局记忆 ${dataSummary.memories} 条；自定义工具 ${dataSummary.customTools} 个；` +
      `提示词 ${dataSummary.prompts} 个。`,
  );
  console.log(
    `    本次新增：文档 ${summary.docs.created} 篇（${summary.docs.chunks} 块）、评测用例 ${summary.evalCases.created} 条、` +
      `记忆 ${summary.memories.created} 条、工具 ${summary.customTool === '已创建' ? 1 : 0} 个。`,
  );
  console.log('');
  console.log('  下一步：');
  console.log('    1) node server.mjs          # 启动服务（默认 http://127.0.0.1:8787）');
  console.log('    2) 浏览器打开工作台，在知识库页面检索"AI Native 六大块"验证种子文档');
  console.log('    3) node scripts/smoke.mjs   # 端到端冒烟（需服务已启动）');
  console.log('');
  process.exitCode = 0;
} catch (err) {
  console.error('');
  console.error(`  ✗ 种子脚本执行失败：${err?.message || err}`);
  if (err?.stack) console.error(err.stack);
  try {
    db.flush();
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
}
