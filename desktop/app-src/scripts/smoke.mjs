#!/usr/bin/env node
/**
 * smoke.mjs — AI Native Studio 端到端冒烟测试（零依赖，直接用原生 fetch）。
 *
 * 覆盖范围（分组）：
 *   base      基础与前端骨架：/api/health、/api/system、首页、静态资源、PWA manifest/icon、11 个页面模块与 6 个样式
 *   platform  平台接口：模型目录与受限标记、提示词版本、能力矩阵（26 项）、设置读写、自定义工具 CRUD+执行、
 *             审计哈希链校验与导出、traces/metrics
 *   cockpit   公司运转台聚合 /api/cockpit、本机信息 /api/machine/local、云电脑主机 CRUD+测试、SSH 状态、
 *             联网搜索 /api/search（真实网络）、飞书/企业微信集成与通知（未配置时中文优雅降级）
 *   knowledge 知识库：种子集合/文档、集合与文档 CRUD、BM25 检索
 *   memory    长期记忆：列表/新增/搜索/更新/删除
 *   uploads   上传与静态回读
 *   chat      会话 CRUD、一次真实 /api/chat（消费 SSE 到 run.done）、团队模式一次、反馈、运行落库与指标
 *   evals     评测用例 CRUD + 一次真实评测运行（轮询到 done）
 *   devices   手机控制接口在无设备/无 ADB 时优雅返回
 *   security  无 API Key / Webhook 明文泄漏、错误响应为中文 JSON
 *
 * 说明：其中 chat / evals / search 分组会发起真实模型调用或真实联网请求。
 * 只跑接口骨架（不花钱、不走网络）：SMOKE_ONLY='base,platform,cockpit,knowledge,memory,uploads,devices,security'
 * （cockpit 里只有 /api/search 一项走网络，可单独跳过：SMOKE_SKIP_SEARCH=1）
 *
 * 用法（需先启动服务并执行过 seed）：
 *   node server.mjs                                   # 默认端口 8787
 *   node scripts/smoke.mjs
 *
 * 自定义目标：
 *   $env:SMOKE_BASE_URL='http://127.0.0.1:8806'; node scripts/smoke.mjs
 *   $env:SMOKE_PORT='8806'; node scripts/smoke.mjs    # 等价写法
 *   $env:SMOKE_ONLY='base,platform'; node scripts/smoke.mjs   # 只跑部分分组
 *
 * 退出码：0 = 全部必测项通过；1 = 有失败；2 = 无法连接服务。
 *
 * 说明：冒烟会创建然后删除自己的知识库集合/文档/记忆/上传/评测用例/会话，
 * 但会保留 1 条反馈和 1 次评测运行作为证据（契约没有删除接口），不影响演示数据。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BASE = (
  process.env.SMOKE_BASE_URL ||
  (process.env.SMOKE_PORT ? `http://127.0.0.1:${process.env.SMOKE_PORT}` : '') ||
  (process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : '') ||
  'http://127.0.0.1:8787'
).replace(/\/+$/, '');

const TIMEOUTS = {
  http: Number(process.env.SMOKE_HTTP_TIMEOUT_MS || 30_000),
  chat: Number(process.env.SMOKE_CHAT_TIMEOUT_MS || 180_000),
  team: Number(process.env.SMOKE_TEAM_TIMEOUT_MS || 300_000),
  eval: Number(process.env.SMOKE_EVAL_TIMEOUT_MS || 240_000),
};

const ONLY = process.env.SMOKE_ONLY
  ? new Set(
      String(process.env.SMOKE_ONLY)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
  : null;

/* ------------------------------------------------------------------ */
/* 输出与断言                                                          */
/* ------------------------------------------------------------------ */

const C = process.stdout.isTTY
  ? { reset: '\u001b[0m', gray: '\u001b[90m', green: '\u001b[32m', red: '\u001b[31m', yellow: '\u001b[33m', cyan: '\u001b[36m', bold: '\u001b[1m' }
  : { reset: '', gray: '', green: '', red: '', yellow: '', cyan: '', bold: '' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

function assertArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label}：期望数组，实际 ${typeof value}`);
  return value;
}

function assertNum(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}：期望数字，实际 ${JSON.stringify(value)}`);
  return value;
}

/* ------------------------------------------------------------------ */
/* HTTP 工具                                                           */
/* ------------------------------------------------------------------ */

/** 所有响应文本（用于最后的 Key 泄漏扫描） */
const seenBodies = [];

async function call(method, path, body, options = {}) {
  const url = /^https?:\/\//.test(path) ? path : `${BASE}${path}`;
  const init = { method, headers: { ...(options.headers || {}) } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (options.raw !== undefined) {
    init.body = options.raw;
    delete init.headers['Content-Type'];
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || TIMEOUTS.http);
  init.signal = controller.signal;
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') throw new Error(`请求超时（${options.timeoutMs || TIMEOUTS.http}ms）：${method} ${path}`);
    const detail = String(err?.cause?.code || err.message || err);
    throw new Error(
      `无法连接 ${url}：${detail}\n     请先在项目目录启动服务：node server.mjs（详见 README「快速开始」）`,
    );
  }
  const text = await res.text();
  clearTimeout(timer);
  if (text.length <= 512 * 1024) seenBodies.push(text);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 500) };
  }
  return { status: res.status, ok: res.ok, headers: res.headers, text, data };
}

async function getJson(path) {
  const res = await call('GET', path);
  if (!res.ok) throw new Error(`GET ${path} → HTTP ${res.status}：${res.text.slice(0, 300)}`);
  return res.data;
}

async function postJson(path, body, options) {
  const res = await call('POST', path, body, options);
  if (!res.ok) throw new Error(`POST ${path} → HTTP ${res.status}：${res.text.slice(0, 300)}`);
  return res.data;
}

async function patchJson(path, body) {
  const res = await call('PATCH', path, body);
  if (!res.ok) throw new Error(`PATCH ${path} → HTTP ${res.status}：${res.text.slice(0, 300)}`);
  return res.data;
}

async function deleteJson(path) {
  const res = await call('DELETE', path);
  if (!res.ok) throw new Error(`DELETE ${path} → HTTP ${res.status}：${res.text.slice(0, 300)}`);
  return res.data;
}

/* ------------------------------------------------------------------ */
/* SSE 消费                                                            */
/* ------------------------------------------------------------------ */

function parseSseBlock(block) {
  let event = 'message';
  const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  let data;
  try {
    data = JSON.parse(dataLines.join('\n'));
  } catch {
    data = { raw: dataLines.join('\n').slice(0, 500) };
  }
  return { event, data };
}

/** 连接 /api/runs/:id/events，收集事件直到 run.done / run.error */
async function consumeRun(runId, { timeoutMs, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${BASE}/api/runs/${encodeURIComponent(runId)}/events`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw new Error(`${label}：SSE 连接失败（${err.name === 'AbortError' ? '超时' : err.message}）`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    clearTimeout(timer);
    throw new Error(`${label}：SSE HTTP ${res.status}：${text.slice(0, 200)}`);
  }
  const events = [];
  let terminal = null;
  let buffer = '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const event = parseSseBlock(block);
        if (!event) continue;
        events.push(event);
        if (event.event === 'run.done' || event.event === 'run.error') {
          terminal = event;
          break;
        }
      }
      if (terminal) break;
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      const seen = events.map((e) => e.event).join(',') || '(无)';
      throw new Error(`${label}：等待 ${timeoutMs}ms 未收到 run.done，已收到事件：${seen}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { events, terminal };
}

/**
 * 兼容两种 SSE 数据格式：
 *  - 扁平：data 直接是事件 payload（CONTRACT §4 示例写法）；
 *  - 信封：{ seq, ts, data: <payload> }（当前实现与前端 core.js attachRun 的约定）。
 */
function ssePayload(event) {
  const data = event?.data;
  if (
    data &&
    typeof data === 'object' &&
    data.data &&
    typeof data.data === 'object' &&
    ('seq' in data || 'ts' in data)
  ) {
    return data.data;
  }
  return data || {};
}

/** 断言一次 run 的 SSE 事件序列与最终状态 */
async function verifyRunSSE({ runId, sessionId, label, timeoutMs, expectTeam = false }) {
  const { events, terminal } = await consumeRun(runId, { timeoutMs, label });
  const types = events.map((e) => e.event);
  const has = (name) => types.includes(name);

  assert(has('run.started'), `${label}：缺少 run.started 事件（收到：${types.join(',')}）`);
  const started = ssePayload(events.find((e) => e.event === 'run.started'));
  assertEqual(started.runId, runId, `${label} run.started.runId`);
  if (sessionId) assertEqual(started.sessionId, sessionId, `${label} run.started.sessionId`);
  assert(started.input, `${label}：run.started 缺少 input`);

  assert(has('plan'), `${label}：缺少 plan 事件（规划结果）`);
  const plan = ssePayload(events.find((e) => e.event === 'plan'));
  assertArray(plan.steps, `${label} plan.steps`);

  assert(has('route'), `${label}：缺少 route 事件（模型路由）`);
  const route = ssePayload(events.find((e) => e.event === 'route'));
  assert(route.providerId, `${label} route.providerId`);
  assert(route.modelId, `${label} route.modelId`);

  assert(has('message.done'), `${label}：缺少 message.done 事件`);
  const messageDone = ssePayload(events.find((e) => e.event === 'message.done'));
  assert(messageDone.messageId, `${label}：message.done 缺少 messageId`);

  assert(terminal, `${label}：SSE 流结束但未收到 run.done / run.error`);
  assertEqual(terminal.event, 'run.done', `${label}：收到 ${terminal.event}（${JSON.stringify(terminal.data).slice(0, 240)}）`);
  const finalData = ssePayload(terminal);
  assertEqual(finalData.status, 'done', `${label} run.done.status`);
  assertNum(finalData.durationMs, `${label} run.done.durationMs`);

  if (expectTeam) {
    const spawned = events.filter((e) => e.event === 'agent.spawn');
    assert(spawned.length >= 1, `${label}：团队模式未收到 agent.spawn 事件（收到：${types.join(',')}）`);
    const doneAgents = events.filter((e) => e.event === 'agent.done');
    assert(doneAgents.length >= 1, `${label}：团队模式未收到 agent.done 事件`);
    assertEqual(events.filter((e) => e.event === 'agent.spawn').length <= 4, true, `${label}：团队子代理数应 ≤4`);
  }
  return { events, terminal, plan, route, messageDone };
}

/** 校验 run 落库（消息/usage/trace/llm_calls） */
async function verifyRunPersisted({ runId, sessionId, label }) {
  const detail = await getJson(`/api/runs/${runId}`);
  const run = detail.run || detail;
  assert(run && run.id === runId, `${label}：GET /api/runs/:id 未返回该 run`);
  assertEqual(run.status, 'done', `${label} run.status（落库后）`);

  const messages = Array.isArray(detail.messages) ? detail.messages : [];
  assert(messages.length >= 2, `${label}：运行详情的消息少于 2 条（user + assistant），实际 ${messages.length}`);
  const assistant = messages.filter((m) => m.role === 'assistant').pop();
  assert(assistant, `${label}：未找到 assistant 消息`);
  assert(String(assistant.content || '').trim().length >= 5, `${label}：assistant 消息内容过短`);

  const runUsage = run.usage || {};
  const msgUsage = assistant.usage || {};
  const totalTokens = Number(runUsage.totalTokens || msgUsage.totalTokens || 0);
  assert(totalTokens > 0, `${label}：未记录 usage token（run.usage=${JSON.stringify(runUsage)}）`);
  assert(run.messageId, `${label}：run.messageId 未落库`);

  const session = await getJson(`/api/sessions/${encodeURIComponent(sessionId)}`);
  const sessionMessages = Array.isArray(session.messages) ? session.messages : [];
  assert(sessionMessages.length >= 2, `${label}：会话消息未落库（${sessionMessages.length} 条）`);
  assert(
    sessionMessages.some((m) => m.role === 'assistant' && String(m.content || '').trim().length >= 5),
    `${label}：会话中缺少 assistant 回答`,
  );

  const llmCalls = assertArray(await getJson(`/api/llm-calls?runId=${encodeURIComponent(runId)}&limit=100`), `${label} llm_calls`);
  assert(llmCalls.length >= 1, `${label}：没有记录 llm_calls`);
  assert(
    llmCalls.some((c) => c.status === 'ok'),
    `${label}：llm_calls 中没有成功调用`,
  );

  const traces = assertArray(await getJson(`/api/traces?runId=${encodeURIComponent(runId)}&limit=200`), `${label} traces`);
  assert(traces.length >= 1, `${label}：没有记录 traces`);
  return { run, assistant, llmCalls, traces, sessionMessages };
}

/* ------------------------------------------------------------------ */
/* 测试执行框架                                                        */
/* ------------------------------------------------------------------ */

const results = [];
const ctx = { runId: null, sessionId: null, teamRunId: null, teamSessionId: null };

async function check(group, name, fn, { required = true } = {}) {
  if (ONLY && !ONLY.has(group)) return;
  const startedAt = Date.now();
  try {
    const note = await fn();
    const ms = Date.now() - startedAt;
    results.push({ group, name, status: 'PASS', note: note || '', ms });
    console.log(`  ${C.green}PASS${C.reset} ${C.gray}[${group}]${C.reset} ${name} ${C.gray}(${ms}ms)${C.reset}${note ? `  ${C.gray}${note}${C.reset}` : ''}`);
  } catch (err) {
    const ms = Date.now() - startedAt;
    const message =
      process.env.SMOKE_DEBUG === '1' && err?.stack ? String(err.stack) : String(err?.message || err);
    if (!required) {
      results.push({ group, name, status: 'WARN', note: message, ms });
      console.log(`  ${C.yellow}WARN${C.reset} ${C.gray}[${group}]${C.reset} ${name} ${C.gray}(${ms}ms)${C.reset}  ${message}`);
      return;
    }
    results.push({ group, name, status: 'FAIL', note: message, ms });
    console.log(`  ${C.red}FAIL${C.reset} ${C.gray}[${group}]${C.reset} ${name} ${C.gray}(${ms}ms)${C.reset}`);
    console.log(`       ${C.red}${message}${C.reset}`);
  }
}

/* ------------------------------------------------------------------ */
/* 分组 base：基础与前端骨架                                          */
/* ------------------------------------------------------------------ */

const PAGE_MODULES = [
  'overview',
  'console',
  'knowledge',
  'memory',
  'models',
  'agents',
  'devices',
  'observability',
  'evals',
  'capabilities',
  'settings',
];
const CSS_FILES = ['tokens.css', 'app.css', 'console.css', 'studio.css', 'devices.css', 'overview.css'];

async function testBase() {
  await check('base', 'GET /api/health 返回应用与供应商健康', async () => {
    const health = await getJson('/api/health');
    assertEqual(health.ok, true, 'health.ok');
    assertEqual(health.app, 'AI Native Studio', 'health.app');
    assert(health.version, 'health.version 为空');
    assertNum(health.uptimeSec, 'health.uptimeSec');
    const providers = assertArray(health.providers, 'health.providers');
    assertEqual(providers.length, 5, 'health.providers 数量');
    for (const p of providers) {
      assert(p.id && p.name, `health.providers 项缺少 id/name：${JSON.stringify(p)}`);
      assert(typeof p.hasKey === 'boolean', `provider ${p.id} 缺少 hasKey`);
    }
    assertEqual(health.routingProfile, 'balanced', 'health.routingProfile 默认档位');
    return `providers=${providers.map((p) => `${p.id}:${p.hasKey ? '✓' : '✗'}`).join(' ')}`;
  });

  await check('base', 'GET /api/system 返回本机地址与局域网地址', async () => {
    const sys = await getJson('/api/system');
    assertEqual(sys.app, 'AI Native Studio', 'system.app');
    assert(sys.node, 'system.node 为空');
    assert(sys.platform, 'system.platform 为空');
    assertEqual(sys.localUrl, BASE, 'system.localUrl 与冒烟目标一致');
    assertArray(sys.lanUrls, 'system.lanUrls');
    assert(sys.dataDir, 'system.dataDir 为空');
    assert(sys.workspaceDir, 'system.workspaceDir 为空');
    assert(Array.isArray(sys.profiles) && sys.profiles.length === 4, 'system.profiles 应为 4 个档位');
    return `lanUrls=${sys.lanUrls.length} dataDir=${sys.dataDir}`;
  });

  await check('base', '首页 / 返回 HTML 且包含应用骨架', async () => {
    const res = await call('GET', '/');
    assertEqual(res.status, 200, '首页状态码');
    assert(String(res.headers.get('content-type') || '').includes('text/html'), '首页 Content-Type 应为 text/html');
    assert(res.text.includes('AI Native Studio'), '首页缺少 "AI Native Studio" 文案');
    assert(res.text.includes('id="page-root"'), '首页缺少 #page-root 挂载点');
    assert(res.text.includes('/js/app.js'), '首页缺少 /js/app.js 入口');
  });

  await check('base', '10 个页面模块与全部样式文件可访问', async () => {
    const missing = [];
    for (const page of PAGE_MODULES) {
      const res = await call('GET', `/js/${page}.js`);
      if (res.status !== 200 || !res.text.includes('export')) missing.push(`/js/${page}.js(${res.status})`);
    }
    for (const css of CSS_FILES) {
      const res = await call('GET', `/css/${css}`);
      if (res.status !== 200) missing.push(`/css/${css}(${res.status})`);
    }
    for (const file of ['/js/core.js', '/js/app.js', '/js/generative-ui.js']) {
      const res = await call('GET', file);
      if (res.status !== 200) missing.push(`${file}(${res.status})`);
    }
    assert(missing.length === 0, `前端文件缺失或异常：${missing.join('、')}`);
    return `pages=${PAGE_MODULES.length} css=${CSS_FILES.length}`;
  });

  await check('base', 'PWA：/manifest.webmanifest 与 /icons/icon.svg 可用', async () => {
    const manifestRes = await call('GET', '/manifest.webmanifest');
    assertEqual(manifestRes.status, 200, '/manifest.webmanifest 状态码');
    assert(
      String(manifestRes.headers.get('content-type') || '').includes('manifest'),
      `/manifest.webmanifest Content-Type 异常：${manifestRes.headers.get('content-type')}`,
    );
    const manifest = manifestRes.data;
    assert(manifest && typeof manifest === 'object', '/manifest.webmanifest 不是合法 JSON');
    assert(manifest.name, 'manifest 缺少 name');
    assert(Array.isArray(manifest.icons) && manifest.icons.length >= 1, 'manifest 缺少 icons');
    const iconRes = await call('GET', '/icons/icon.svg');
    assertEqual(iconRes.status, 200, '/icons/icon.svg 状态码');
    assert(String(iconRes.headers.get('content-type') || '').includes('svg'), 'icon.svg Content-Type 应为 image/svg+xml');
    assert(iconRes.text.includes('<svg'), 'icon.svg 内容不是 SVG');
    return `manifest.name=${manifest.name}`;
  });
}

/* ------------------------------------------------------------------ */
/* 分组 platform：平台接口                                             */
/* ------------------------------------------------------------------ */

async function testPlatform() {
  await check('platform', 'GET /api/models：5 供应商 / 4 档位 / Claude 受限', async () => {
    const models = await getJson('/api/models');
    assertArray(models.providers, 'models.providers');
    assertEqual(models.providers.length, 5, '供应商数量');
    assertArray(models.profiles, 'models.profiles');
    assertEqual(models.profiles.length, 4, '路由档位数量');
    assert(models.roles && models.roles.planner, 'models.roles 缺少 planner 角色链');
    const claude = models.providers.find((p) => p.id === 'claude');
    assert(claude, '缺少 claude 供应商');
    assertEqual(claude.restricted, true, 'Claude 应标记 restricted');
    for (const p of models.providers) {
      if (p.id === 'claude') continue;
      assertEqual(p.hasKey, true, `${p.id} 应已配置 API Key（.env）`);
      assert(p.keyMasked && p.keyMasked.includes('•'), `${p.id} keyMasked 未脱敏`);
      assert(Array.isArray(p.models) && p.models.length >= 1, `${p.id} 缺少模型列表`);
    }
    return `providers=${models.providers.map((p) => `${p.id}${p.restricted ? '(受限)' : ''}`).join(',')}`;
  });

  await check('platform', 'GET /api/prompts：默认提示词齐全且可取全文', async () => {
    const prompts = assertArray(await getJson('/api/prompts'), 'prompts');
    assert(prompts.length >= 14, `提示词数量应 ≥14（实际 ${prompts.length}）`);
    const consolePrompt = prompts.find((p) => p.key === 'system.console');
    assert(consolePrompt, '缺少 system.console 提示词');
    assert(consolePrompt.activeVersion >= 1, 'system.console 缺少 activeVersion');
    assertArray(consolePrompt.versions, 'system.console.versions');
    const full = await getJson('/api/prompts/system.console');
    assert(String(full.activeContent || '').length > 200, 'system.console 的 activeContent 过短');
    assert(full.activeContent.includes('AI Native'), 'system.console 内容异常（不含产品名）');
    return `prompts=${prompts.length} system.console v${consolePrompt.activeVersion}`;
  });

  await check('platform', 'GET /api/capabilities：六大块 26 项 + 统计', async () => {
    const caps = await getJson('/api/capabilities');
    const blocks = assertArray(caps.blocks, 'capabilities.blocks');
    assertEqual(blocks.length, 6, '能力块数量');
    const itemCount = blocks.reduce((n, b) => n + (b.items || []).length, 0);
    const summary = caps.summary || {};
    assertEqual(summary.total, 26, 'capabilities.summary.total（能力矩阵应为 26 项）');
    assertEqual(itemCount, 26, `各块 items 合计（实际 ${itemCount}）`);
    assertEqual(summary.done + summary.partial + summary.demo, 26, 'done+partial+demo 合计');
    assert(caps.stats && typeof caps.stats === 'object', 'capabilities 缺少 stats');
    assert(Array.isArray(caps.essences) && caps.essences.length >= 4, 'capabilities 缺少与四本质的对照 essences');
    return `total=${summary.total} done=${summary.done} partial=${summary.partial} demo=${summary.demo}`;
  });

  await check('platform', 'GET/PATCH /api/settings 读写一致（幂等）', async () => {
    const settings = await getJson('/api/settings');
    assert(settings.routingProfile, 'settings.routingProfile 为空');
    assert(settings.approvalMode, 'settings.approvalMode 为空');
    const next = await patchJson('/api/settings', { routingProfile: settings.routingProfile });
    assertEqual(next.routingProfile, settings.routingProfile, 'PATCH 后 routingProfile');
    return `routingProfile=${next.routingProfile} approvalMode=${next.approvalMode}`;
  });

  await check('platform', '自定义工具 CRUD + 真实 HTTP 执行', async () => {
    const tools = assertArray(await getJson('/api/tools'), 'tools');
    const seedTool = tools.find((t) => t.name === 'local_health_check');
    assert(seedTool, '未找到 seed 写入的 local_health_check 工具（请先运行 node scripts/seed.mjs）');
    const suffix = Date.now().toString(36).slice(-6);
    const toolName = `smoke_health_${suffix}`;
    const created = await postJson('/api/tools', {
      name: toolName,
      description: '冒烟测试：GET 本机 /api/health（执行后自动删除）',
      params: [],
      type: 'http',
      config: { url: `${BASE}/api/health`, method: 'GET', headers: {} },
      risk: 'low',
      enabled: true,
    });
    assert(created.id, '创建自定义工具未返回 id');
    try {
      const tested = await postJson(`/api/tools/${created.id}/test`, { args: {} });
      assertEqual(tested.ok, true, `自定义工具执行失败：${tested.error || ''}`);
      assert(tested.result && tested.result.status === 200, '自定义工具返回状态异常');
      const listed = assertArray(await getJson('/api/tools'), 'tools（创建后）');
      assert(listed.some((t) => t.id === created.id), '新建工具未出现在列表中');
    } finally {
      const deleted = await deleteJson(`/api/tools/${created.id}`);
      assert(deleted.ok, '删除自定义工具失败');
    }
    return `seedTool=${seedTool.id} 已创建并删除 ${toolName}`;
  });

  await check('platform', 'GET /api/audit：哈希链校验 ok + JSONL 导出', async () => {
    const audit = await getJson('/api/audit?limit=100');
    assertArray(audit.items, 'audit.items');
    assert(audit.chain, 'audit 缺少 chain');
    assertEqual(audit.chain.ok, true, `审计哈希链校验失败：${JSON.stringify(audit.chain)}`);
    assertNum(audit.chain.count, 'audit.chain.count');
    const exported = await call('GET', '/api/audit/export?limit=50');
    assertEqual(exported.status, 200, '审计导出状态码');
    assert(
      String(exported.headers.get('content-type') || '').includes('ndjson'),
      `审计导出 Content-Type 异常：${exported.headers.get('content-type')}`,
    );
    return `chain=ok count=${audit.chain.count} export=${exported.text.trim().split('\n').filter(Boolean).length} 行`;
  });

  await check('platform', 'GET /api/metrics：统计结构完整', async () => {
    const metrics = await getJson('/api/metrics?window=24h');
    assert(metrics.totals && typeof metrics.totals === 'object', 'metrics.totals 缺失');
    for (const key of ['runs', 'llmCalls', 'toolCalls', 'successRate', 'avgLatencyMs', 'p50', 'p95', 'tokens', 'costUsd']) {
      assert(key in metrics.totals, `metrics.totals 缺少 ${key}`);
    }
    assertArray(metrics.byProvider, 'metrics.byProvider');
    assertArray(metrics.byModel, 'metrics.byModel');
    assertArray(metrics.series, 'metrics.series');
    return `runs=${metrics.totals.runs} llmCalls=${metrics.totals.llmCalls}`;
  });
}

/* ------------------------------------------------------------------ */
/* 分组 cockpit：公司运转台 / 本机 / 云电脑 / 联网搜索 / 消息集成      */
/* ------------------------------------------------------------------ */

async function testCockpit() {
  await check('cockpit', 'GET /api/cockpit：7/7 Agent、任务/时间线、本机与集成状态', async () => {
    const cockpit = await getJson('/api/cockpit');
    const company = cockpit.company || {};
    assertEqual(company.totalAgents, 7, 'cockpit.company.totalAgents（7 个 Agent）');
    assertEqual(company.onlineAgents, 7, 'cockpit.company.onlineAgents（全部在岗）');
    assert(company.name, 'cockpit.company.name 为空');
    assert(/^\d{4}-\d{2}-\d{2}T/.test(String(company.time || '')), `cockpit.company.time 不是本地时间格式：${company.time}`);
    const ceo = cockpit.ceo || {};
    assertEqual(ceo.id, 'ceo', 'cockpit.ceo.id');
    assert(ceo.providerId && ceo.modelId, 'cockpit.ceo 缺少模型');
    const agents = assertArray(cockpit.agents, 'cockpit.agents');
    assertEqual(agents.length, 6, 'cockpit.agents 数量（CEO 之外的 6 个 Agent）');
    for (const agent of agents) {
      assert(agent.id && agent.name && Array.isArray(agent.kpi), `cockpit agent 字段不完整：${JSON.stringify(agent).slice(0, 120)}`);
      assert(agent.kpi.length >= 3, `agent ${agent.id} 的 kpi 数量应 ≥3`);
    }
    const edges = assertArray(cockpit.edges, 'cockpit.edges');
    assert(edges.length >= 6, `cockpit.edges 应 ≥6（实际 ${edges.length}）`);
    for (const edge of edges) assert(Array.isArray(edge) && edge.length === 2, 'cockpit.edges 每条应为 [from, to]');
    assertArray(cockpit.tasks, 'cockpit.tasks');
    assertArray(cockpit.timeline, 'cockpit.timeline');
    const system = cockpit.system || {};
    assert(system.hostname, 'cockpit.system.hostname 为空');
    assert(system.workspaceDir, 'cockpit.system.workspaceDir 为空（默认应为用户主目录）');
    assertNum(system.cpuLoadPct, 'cockpit.system.cpuLoadPct');
    assertNum(system.memUsedPct, 'cockpit.system.memUsedPct');
    assert(system.memUsedPct >= 0 && system.memUsedPct <= 100, `memUsedPct 应在 0~100：${system.memUsedPct}`);
    assertNum(system.memTotalGB, 'cockpit.system.memTotalGB');
    assertArray(system.disks, 'cockpit.system.disks');
    assert(cockpit.integrations && typeof cockpit.integrations === 'object', 'cockpit.integrations 缺失');
    assert(typeof cockpit.integrations.webSearch === 'boolean', 'cockpit.integrations.webSearch 应为布尔值');
    const stats = cockpit.stats || {};
    for (const key of ['runs', 'llmCalls', 'toolCalls', 'costUsd', 'p50', 'approvals']) {
      assertNum(stats[key], `cockpit.stats.${key}`);
    }
    return `agents=${agents.length}+CEO tasks=${cockpit.tasks.length} timeline=${cockpit.timeline.length} cpu=${system.cpuLoadPct}% mem=${system.memUsedPct}% runs=${stats.runs}`;
  });

  await check('cockpit', 'GET /api/machine/local：真实 CPU/内存/磁盘/主目录', async () => {
    const local = await getJson('/api/machine/local');
    assert(local.hostname, 'machine.local.hostname 为空');
    assertEqual(local.platform, 'win32', 'machine.local.platform');
    assert(/^v\d+/.test(String(local.node || '')), `machine.local.node 异常：${local.node}`);
    assert(local.cpu && local.cpu.model, 'machine.local.cpu.model 为空');
    assertNum(local.cpu.logical, 'machine.local.cpu.logical');
    assert(local.cpu.logical >= 1, 'cpu.logical 应 ≥1');
    assertNum(local.memory.totalBytes, 'memory.totalBytes');
    assert(local.memory.totalBytes > 0, 'memory.totalBytes 应 >0');
    assertNum(local.memory.usedPct, 'memory.usedPct');
    assertArray(local.disks, 'machine.local.disks');
    assert(local.disks.length >= 1, '本机至少应识别到 1 个磁盘');
    assert(local.workspaceDir, 'machine.local.workspaceDir 为空');
    assert(['powershell-cim', 'node-os'].includes(local.source), `machine.local.source 异常：${local.source}`);
    assertArray(local.topProcesses, 'machine.local.topProcesses');
    assert(typeof local.adb?.available === 'boolean', 'machine.local.adb.available 应为布尔值');
    return `host=${local.hostname} cpu=${local.cpu.logical}核 ${local.cpu.loadPct}% mem=${local.memory.usedPct}% disks=${local.disks.length} source=${local.source}`;
  });

  await check('cockpit', '云电脑：SSH 状态 + 远程主机 CRUD/测试/删除', async () => {
    const status = await getJson('/api/machine/status');
    assert(status.ssh && typeof status.ssh.available === 'boolean', 'machine/status.ssh.available 应为布尔值');
    assertNum(status.count, 'machine/status.count');
    const initial = assertArray(await getJson('/api/machine/hosts'), 'machine/hosts');
    const suffix = Date.now().toString(36).slice(-6);
    let hostId = null;
    try {
      const created = await postJson('/api/machine/hosts', {
        name: `冒烟测试主机-${suffix}`,
        host: '192.0.2.1',
        port: 22,
        user: `qa${suffix}`,
        keyPath: '~/.ssh/id_ed25519',
      });
      assert(created && created.id, '创建远程主机未返回 id');
      hostId = created.id;
      assertEqual(created.host, '192.0.2.1', '远程主机 host');
      assert(!('keyPath' in created), '远程主机返回结果不应包含 keyPath 明文');
      if (created.keyPathMasked) {
        assert(String(created.keyPathMasked).includes('•••'), `keyPathMasked 未脱敏（应隐藏中间目录）：${created.keyPathMasked}`);
      }
      const hosts = assertArray(await getJson('/api/machine/hosts'), 'machine/hosts（创建后）');
      assert(hosts.some((h) => h.id === hostId), '新建远程主机未出现在列表');
      const tested = await postJson(`/api/machine/hosts/${hostId}/test`, {});
      assert(typeof tested.ok === 'boolean', 'SSH 测试缺少 ok 字段');
      assert(
        typeof tested.detail === 'string' && /[\u4e00-\u9fa5]/.test(tested.detail),
        `SSH 测试应返回中文说明：${JSON.stringify(tested).slice(0, 200)}`,
      );
      assertEqual(tested.ok, false, '对 192.0.2.1（TEST-NET 不可达地址）的 SSH 测试应失败但优雅返回');
      const removed = await deleteJson(`/api/machine/hosts/${hostId}`);
      assertEqual(removed.ok, true, '删除远程主机失败');
      hostId = null;
      const after = assertArray(await getJson('/api/machine/hosts'), 'machine/hosts（删除后）');
      assert(!after.some((h) => h.id === created.id), '删除后远程主机仍存在');
    } finally {
      if (hostId) {
        try {
          await deleteJson(`/api/machine/hosts/${hostId}`);
        } catch {
          /* ignore cleanup error */
        }
      }
    }
    return `ssh=${status.ssh.available} hostsBefore=${initial.length} CRUD+测试+删除通过`;
  });

  await check('cockpit', 'GET /api/search：真实联网搜索返回带 URL 的结果', async () => {
    if (process.env.SMOKE_SKIP_SEARCH === '1') return '已按 SMOKE_SKIP_SEARCH=1 跳过';
    const res = await call('GET', '/api/search?q=AI%20Native&limit=3', undefined, { timeoutMs: 60000 });
    assertEqual(res.status, 200, `/api/search 状态码（${res.text.slice(0, 120)}）`);
    const data = res.data || {};
    assertEqual(data.ok, true, `联网搜索失败：${data.error || 'ok 不为 true'}`);
    const results = assertArray(data.results, 'search.results');
    assert(results.length >= 1, '联网搜索无结果（可能是网络不可达）');
    for (const item of results) {
      assert(item.title, '搜索结果缺少 title');
      assert(/^https?:\/\//.test(String(item.url || '')), `搜索结果 url 非法：${item.url}`);
      assert(item.source, '搜索结果缺少 source');
    }
    assertNum(data.tookMs, 'search.tookMs');
    const empty = await call('GET', '/api/search');
    assertEqual(empty.status, 400, 'GET /api/search 缺少 q 时应返回 400');
    assert(/[\u4e00-\u9fa5]/.test(String(empty.data?.error || '')), '搜索缺参错误信息应为中文');
    return `results=${results.length} via=${data.via || data.provider} tookMs=${data.tookMs}`;
  });

  await check('cockpit', '消息集成：GET 脱敏 + 测试接口中文错误', async () => {
    const integ = await getJson('/api/integrations');
    for (const field of ['feishuWebhook', 'wecomWebhook', 'genericWebhook']) {
      assert(typeof integ[field] === 'string', `/api/integrations.${field} 应为字符串`);
      if (integ[field]) {
        assert(integ[field].startsWith('••••••'), `${field} 未脱敏：${integ[field].slice(0, 12)}`);
        assert(!/^https?:\/\//.test(integ[field]), `${field} 返回了明文地址`);
      }
    }
    for (const kind of ['feishu', 'wecom', 'generic']) {
      assert(integ.channels && integ.channels[kind], `/api/integrations 缺少 channels.${kind}`);
      assert(typeof integ.channels[kind].configured === 'boolean', `channels.${kind}.configured 应为布尔值`);
    }
    assert(integ.webSearch && typeof integ.webSearch.ok === 'boolean', 'integrations.webSearch.ok 应为布尔值');
    assertArray(integ.webSearch.providers, 'integrations.webSearch.providers');
    assertArray(integ.configured, 'integrations.configured');
    const tested = await postJson('/api/integrations/test', { kind: 'feishu' });
    assertEqual(tested.kind, 'feishu', '集成测试 kind 回显');
    assert(typeof tested.ok === 'boolean', '集成测试缺少 ok');
    if (!tested.ok) {
      assert(
        /[\u4e00-\u9fa5]/.test(String(tested.error || '')),
        `未配置渠道应返回中文错误：${JSON.stringify(tested).slice(0, 200)}`,
      );
    }
    const bad = await call('POST', '/api/integrations/test', { kind: 'unknown' });
    assertEqual(bad.status, 400, '未知通知渠道应返回 400');
    return `channels=${Object.entries(integ.channels)
      .map(([k, v]) => `${k}:${v.configured ? '已配置' : '未配置'}`)
      .join(',')} webSearch=${integ.webSearch.ok}`;
  });

  await check('cockpit', '通知：GET /api/notify/status + POST /api/notify/test 优雅返回', async () => {
    const status = await getJson('/api/notify/status');
    assert(typeof status.enabled === 'boolean', 'notify/status.enabled 应为布尔值');
    assert(status.notifyOn && typeof status.notifyOn.runDone === 'boolean', 'notify/status.notifyOn 结构异常');
    assert(status.channels && status.channels.feishu, 'notify/status.channels 缺失');
    const result = await postJson('/api/notify/test', {
      title: '冒烟测试通知',
      text: '仅用于端到端冒烟，不发送给真人。',
    });
    assertArray(result.sent, 'notify/test.sent');
    assertArray(result.errors, 'notify/test.errors');
    assert(typeof result.ok === 'boolean', 'notify/test.ok 应为布尔值');
    if (!result.ok) {
      assert(result.errors.length >= 1, '通知失败时应返回 errors 原因');
      assert(/[\u4e00-\u9fa5]/.test(String(result.errors[0]?.error || '')), '通知失败原因应为中文');
    }
    return `enabled=${status.enabled} configured=${
      Object.entries(status.channels).filter(([, v]) => v.configured).length
    } ok=${result.ok} errors=${result.errors.length}`;
  });
}

/* ------------------------------------------------------------------ */
/* 分组 knowledge：知识库                                              */
/* ------------------------------------------------------------------ */

async function testKnowledge() {
  const collectionName = `冒烟测试集合-${Date.now().toString(36)}`;
  const created = { collectionId: null, docId: null };

  await check('knowledge', '种子知识库存在（集合「AI Native 能力框架」≥3 篇文档）', async () => {
    const collections = assertArray(await getJson('/api/knowledge/collections'), 'knowledge.collections');
    const seed = collections.find((c) => c.name === 'AI Native 能力框架');
    assert(seed, '未找到 seed 知识库集合「AI Native 能力框架」（请先运行 node scripts/seed.mjs）');
    const docs = assertArray(
      await getJson(`/api/knowledge/documents?collectionId=${encodeURIComponent(seed.id)}`),
      'seed documents',
    );
    assert(docs.length >= 3, `seed 知识库文档应 ≥3 篇（实际 ${docs.length}）`);
    assert((seed.docCount || 0) >= 3, `seed 集合 docCount 应 ≥3（实际 ${seed.docCount}）`);
    return `collection=${seed.id} docs=${docs.length}`;
  });

  await check('knowledge', '知识库集合 + 文档 CRUD', async () => {
    const collection = await postJson('/api/knowledge/collections', {
      name: collectionName,
      description: '冒烟测试临时集合（测试结束会删除）',
      color: '#41D99E',
    });
    assert(collection.id, '创建集合未返回 id');
    created.collectionId = collection.id;
    const doc = await postJson('/api/knowledge/documents', {
      collectionId: collection.id,
      title: '冒烟测试文档',
      text:
        'AI Native Studio 冒烟测试文档。BM25 是一种词法检索算法，通过词频与逆文档频率计算相关性。' +
        '本文用于验证知识库文档创建、分块、检索与删除流程。引用溯源要求回答标注 [1][2]。',
      source: 'smoke',
    });
    // 兼容两种返回：{...document, chunks:数量} 或 {document, chunks:[...]}
    const docId = doc.document?.id || doc.id;
    const chunkCount = Array.isArray(doc.chunks)
      ? doc.chunks.length
      : Number(doc.chunks ?? doc.chunkCount ?? doc.document?.chunkCount ?? 0);
    assert(docId, `创建文档未返回文档 id（响应：${JSON.stringify(doc).slice(0, 200)}）`);
    assert(chunkCount >= 1, '创建文档未切块');
    created.docId = docId;

    const docs = assertArray(
      await getJson(`/api/knowledge/documents?collectionId=${encodeURIComponent(collection.id)}`),
      'documents',
    );
    assertEqual(docs.length, 1, '集合中文档数');
    const updatedCollections = assertArray(await getJson('/api/knowledge/collections'), 'collections（更新后）');
    const found = updatedCollections.find((c) => c.id === collection.id);
    assert(found && found.docCount === 1, `集合 docCount 未更新：${JSON.stringify(found)}`);
    return `collection=${collection.id} doc=${docId} chunks=${chunkCount}`;
  });

  await check('knowledge', 'BM25 检索：种子集合与测试集合均可命中', async () => {
    const collections = assertArray(await getJson('/api/knowledge/collections'), 'collections');
    const seed = collections.find((c) => c.name === 'AI Native 能力框架');
    assert(seed, '缺少种子集合');
    const seedSearch = await postJson('/api/knowledge/search', { query: 'AI Native 六大能力框架', topK: 5 });
    const seedResults = assertArray(seedSearch.results, 'search.results');
    assert(seedResults.length >= 1, '种子集合检索无结果');
    assert(seedResults[0].text && seedResults[0].title, '检索结果缺少 text/title');
    assertNum(seedResults[0].score, '检索结果 score');
    assert(seedResults[0].score > 0, `检索结果 score 应 >0，实际 ${seedResults[0].score}`);

    const testResults = await postJson('/api/knowledge/search', {
      query: 'BM25 词法检索',
      collectionIds: [created.collectionId],
      topK: 3,
    });
    assertArray(testResults.results, '测试集合 search.results');
    assert(testResults.results.length >= 1, '测试集合检索无结果');
    assert(testResults.tookMs >= 0, '检索接口缺少 tookMs');
    return `seedHits=${seedResults.length} testHits=${testResults.results.length} score=${seedResults[0].score}`;
  });

  await check('knowledge', '删除文档与集合后不再返回', async () => {
    assert(created.docId, '缺少上一步创建的文档 id');
    await deleteJson(`/api/knowledge/documents/${created.docId}`);
    const docs = assertArray(
      await getJson(`/api/knowledge/documents?collectionId=${encodeURIComponent(created.collectionId)}`),
      'documents（删除后）',
    );
    assertEqual(docs.length, 0, '删除后文档数');
    await deleteJson(`/api/knowledge/collections/${created.collectionId}`);
    const collections = assertArray(await getJson('/api/knowledge/collections'), 'collections（删除后）');
    assert(!collections.some((c) => c.id === created.collectionId), '删除后集合仍存在');
    return '已清理测试集合并验证删除';
  });
}

/* ------------------------------------------------------------------ */
/* 分组 memory：长期记忆                                               */
/* ------------------------------------------------------------------ */

async function testMemory() {
  let memoryId = null;
  const marker = `冒烟测试记忆-${Date.now().toString(36)}`;

  await check('memory', '种子全局记忆存在（≥3 条）', async () => {
    const items = assertArray(await getJson('/api/memory?scope=global'), 'memory（global）');
    assert(items.length >= 3, `全局记忆应 ≥3 条（实际 ${items.length}，请先运行 seed）`);
    assert(
      items.some((m) => String(m.content || '').includes('安全红线')),
      '未找到 seed 写入的安全红线记忆',
    );
    return `global=${items.length}`;
  });

  await check('memory', '记忆新增/列表/检索/更新/删除', async () => {
    const created = await postJson('/api/memory', {
      scope: 'global',
      kind: 'lesson',
      content: marker,
      importance: 3,
    });
    assert(created.id, '创建记忆未返回 id');
    memoryId = created.id;
    const listed = assertArray(await getJson(`/api/memory?q=${encodeURIComponent('冒烟测试记忆')}`), 'memory?q=');
    assert(listed.some((m) => m.id === memoryId), '按 q 搜索未命中新建记忆');
    const searched = await postJson('/api/memory/search', { query: '冒烟测试记忆', scope: 'global' });
    assertArray(searched.results, 'memory/search.results');
    assert(searched.results.some((m) => m.id === memoryId), '记忆检索未命中新建记忆');
    const updated = await patchJson(`/api/memory/${memoryId}`, { importance: 5 });
    assertEqual(updated.importance, 5, '更新后的重要性');
    await deleteJson(`/api/memory/${memoryId}`);
    memoryId = null;
    const after = assertArray(await getJson('/api/memory?scope=global'), 'memory（删除后）');
    assert(!after.some((m) => m.id === created.id), '删除后记忆仍存在');
    return 'CRUD + 检索通过';
  });

  // 清理：若上面中途失败，尽量删除遗留记忆
  if (memoryId) {
    try {
      await deleteJson(`/api/memory/${memoryId}`);
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------------------------------------------ */
/* 分组 uploads：上传                                                 */
/* ------------------------------------------------------------------ */

async function testUploads() {
  let uploadId = null;
  let uploadUrl = null;
  await check('uploads', 'POST /api/uploads 上传文本并可回读', async () => {
    const content = 'AI Native Studio 冒烟上传测试内容 · smoke upload';
    const upload = await postJson('/api/uploads', {
      name: 'smoke-上传测试.txt',
      mime: 'text/plain',
      dataBase64: Buffer.from(content, 'utf8').toString('base64'),
    });
    assert(upload.id, '上传未返回 id');
    assertEqual(upload.size, Buffer.byteLength(content, 'utf8'), '上传 size');
    assert(upload.url && upload.url.startsWith('/uploads/'), '上传未返回 /uploads/ URL');
    uploadId = upload.id;
    uploadUrl = upload.url;
    const fetched = await call('GET', upload.url);
    assertEqual(fetched.status, 200, '上传文件回读状态码');
    assert(fetched.text === content, '上传文件内容与原始内容不一致');
    const meta = await getJson(`/api/uploads/${upload.id}`);
    assertEqual(meta.id, upload.id, 'GET /api/uploads/:id');
    return `id=${upload.id} size=${upload.size}`;
  });

  await check('uploads', 'DELETE /api/uploads/:id 后文件不可访问', async () => {
    assert(uploadId, '缺少上一步上传的 id');
    await deleteJson(`/api/uploads/${uploadId}`);
    const fetched = await call('GET', uploadUrl);
    assertEqual(fetched.status, 404, '删除后文件回读状态码');
    return '删除并确认 404';
  });
}

/* ------------------------------------------------------------------ */
/* 分组 chat：会话 + 真实对话 + 团队模式 + 反馈                        */
/* ------------------------------------------------------------------ */

async function testChat() {
  await check('chat', '会话 CRUD：创建/列表/详情/重命名', async () => {
    const session = await postJson('/api/sessions', { title: '冒烟测试会话' });
    assert(session.id, '创建会话未返回 id');
    ctx.sessionId = session.id;
    const list = assertArray(await getJson('/api/sessions?limit=20'), 'sessions');
    assert(list.some((s) => s.id === session.id), '新建会话未出现在列表');
    const detail = await getJson(`/api/sessions/${session.id}`);
    assert(detail.session && detail.session.id === session.id, '会话详情结构异常');
    assertArray(detail.messages, '会话详情 messages');
    const renamed = await patchJson(`/api/sessions/${session.id}`, { title: `冒烟测试会话-${Date.now().toString(36)}` });
    assert(renamed.title && renamed.title.startsWith('冒烟测试会话'), '重命名会话失败');
    return `sessionId=${session.id}`;
  });

  await check(
    'chat',
    '真实 /api/chat（单 Agent）：SSE 事件齐全 + 消息/usage/轨迹落库',
    async () => {
      const chat = await postJson('/api/chat', {
        sessionId: ctx.sessionId,
        message: '用一句话说明这个产品能做什么。',
      });
      assert(chat.runId, '/api/chat 未返回 runId');
      assert(chat.sessionId, '/api/chat 未返回 sessionId');
      ctx.runId = chat.runId;
      const { messageDone, route } = await verifyRunSSE({
        runId: chat.runId,
        sessionId: chat.sessionId,
        label: '单 Agent 对话',
        timeoutMs: TIMEOUTS.chat,
      });
      assert(messageDone.confidence === undefined || typeof messageDone.confidence === 'number', 'message.done.confidence 类型');
      const persisted = await verifyRunPersisted({
        runId: chat.runId,
        sessionId: chat.sessionId,
        label: '单 Agent 对话',
      });
      return `route=${route.providerId}:${route.modelId} tokens=${persisted.run.usage?.totalTokens ?? persisted.assistant.usage?.totalTokens}`;
    },
    { required: true },
  );

  await check('chat', '团队模式（mode=team）：agent.* 事件 + 成员落库 + run.done', async () => {
    const chat = await postJson('/api/chat', {
      message: '用一句话说明 AI 控制 AI 的团队协作方式。',
      mode: 'team',
    });
    assert(chat.runId, '团队 /api/chat 未返回 runId');
    ctx.teamRunId = chat.runId;
    ctx.teamSessionId = chat.sessionId;
    await verifyRunSSE({
      runId: chat.runId,
      sessionId: chat.sessionId,
      label: '团队模式',
      timeoutMs: TIMEOUTS.team,
      expectTeam: true,
    });
    const detail = await getJson(`/api/runs/${chat.runId}`);
    const run = detail.run || detail;
    const members = run.team?.members || detail.team?.members || [];
    assert(members.length >= 1, '团队 run 未落库 team.members');
    assert(members.length <= 4, `团队子代理数应 ≤4（实际 ${members.length}）`);
    return `members=${members.length} roles=${members.map((m) => m.role || m.id).join(',')}`;
  });

  await check('chat', '反馈：POST /api/feedback + 统计更新', async () => {
    assert(ctx.runId, '缺少单 Agent runId（上一步失败）');
    const before = await getJson('/api/feedback/stats');
    const feedback = await postJson('/api/feedback', {
      runId: ctx.runId,
      rating: 'up',
      reason: '冒烟测试：回答符合预期',
      tags: ['smoke'],
    });
    assert(feedback.id, '反馈未返回 id');
    assertEqual(feedback.rating, 'up', '反馈 rating');
    const after = await getJson('/api/feedback/stats');
    assert(after.total >= before.total + 1, '反馈统计未增加');
    return `feedback=${feedback.id} total=${after.total}`;
  });

  await check('chat', '运行后指标与轨迹可查询', async () => {
    assert(ctx.runId, '缺少单 Agent runId');
    const metrics = await getJson('/api/metrics?window=24h');
    assert(metrics.totals.runs >= 1, 'metrics.totals.runs 应 ≥1');
    assert(metrics.totals.llmCalls >= 1, 'metrics.totals.llmCalls 应 ≥1');
    assert(metrics.totals.tokens > 0, 'metrics.totals.tokens 应 >0');
    const traces = assertArray(await getJson(`/api/traces?runId=${encodeURIComponent(ctx.runId)}`), 'traces');
    assert(traces.length >= 1, '按 runId 查询 traces 为空');
    const toolCalls = assertArray(await getJson('/api/tool-calls?limit=100'), 'toolCalls');
    const calls = assertArray(await getJson('/api/llm-calls?limit=100'), 'llmCalls');
    return `runs=${metrics.totals.runs} llmCalls=${metrics.totals.llmCalls} traces=${traces.length} toolCalls=${toolCalls.length} totalLlm=${calls.length}`;
  });

  await check('chat', 'GET /api/approvals/pending 返回数组（无待审批也正常）', async () => {
    const pending = await getJson('/api/approvals/pending');
    assertArray(pending, 'approvals.pending');
    return `pending=${pending.length}`;
  });

  await check('chat', '会话删除（清理冒烟会话）', async () => {
    if (!ctx.sessionId) throw new Error('缺少会话 id');
    const result = await deleteJson(`/api/sessions/${ctx.sessionId}`);
    assert(result && (result.ok === true || result.id), '删除会话返回异常');
    const sessions = assertArray(await getJson('/api/sessions?limit=50'), 'sessions（删除后）');
    assert(!sessions.some((s) => s.id === ctx.sessionId), '删除后会话仍存在');
    if (ctx.teamSessionId) {
      try {
        await deleteJson(`/api/sessions/${ctx.teamSessionId}`);
      } catch {
        /* 团队会话删除失败不影响主流程 */
      }
    }
    return '已清理测试会话';
  });
}

/* ------------------------------------------------------------------ */
/* 分组 evals：评测                                                    */
/* ------------------------------------------------------------------ */

async function testEvals() {
  let caseId = null;
  let evalRunId = null;

  await check('evals', '种子评测用例存在（≥4 条）', async () => {
    const cases = assertArray(await getJson('/api/evals/cases'), 'eval cases');
    assert(cases.length >= 4, `评测用例应 ≥4 条（实际 ${cases.length}，请先运行 seed）`);
    assert(
      cases.some((c) => c.name === '多模型路由与自动降级'),
      '未找到 seed 写入的"多模型路由与自动降级"用例',
    );
    return `cases=${cases.length}`;
  });

  await check('evals', '评测用例 CRUD + 一次真实评测运行（轮询到 done）', async () => {
    const created = await postJson('/api/evals/cases', {
      name: `冒烟评测用例-${Date.now().toString(36)}`,
      input: '用一句话说明 AI Native 工作台与传统软件的最大区别。',
      expectedKeywords: ['模型', '目标'],
      rubric: '回答需点明：模型是核心逻辑单元、用户以目标驱动使用；表达简洁。',
      tags: ['smoke'],
    });
    assert(created.id, '创建评测用例未返回 id');
    caseId = created.id;
    const patched = await patchJson(`/api/evals/cases/${caseId}`, { tags: ['smoke', 'qa'] });
    assertArray(patched.tags, '更新后 tags');

    const started = await postJson('/api/evals/run', {
      caseIds: [caseId],
      providerId: 'deepseek',
      modelId: 'deepseek-v4.1-flash',
    });
    assert(started.evalRunId, '评测启动未返回 evalRunId');
    evalRunId = started.evalRunId;
    const deadline = Date.now() + TIMEOUTS.eval;
    let run = null;
    while (Date.now() < deadline) {
      run = await getJson(`/api/evals/runs/${evalRunId}`);
      if (run.status === 'done' || run.status === 'failed') break;
      await sleep(2000);
    }
    assert(run, '评测运行无返回');
    assertEqual(run.status, 'done', `评测运行状态（${run.error || '超时未完成'}）`);
    assertArray(run.results, 'eval run results');
    assertEqual(run.results.length, 1, '评测结果条数');
    assert(run.summary && run.summary.total === 1, '评测 summary.total 应为 1');
    assertNum(run.results[0].score, '评测结果 score');
    assert(typeof run.summary.passRate === 'number', '评测 summary.passRate 类型');
    return `evalRun=${evalRunId} score=${run.results[0].score} passRate=${run.summary.passRate} cost=$${run.costUsd ?? 0}`;
  });

  await check('evals', '删除冒烟评测用例（保留评测运行作为证据）', async () => {
    assert(caseId, '缺少评测用例 id');
    await deleteJson(`/api/evals/cases/${caseId}`);
    const cases = assertArray(await getJson('/api/evals/cases'), 'eval cases（删除后）');
    assert(!cases.some((c) => c.id === caseId), '删除后评测用例仍存在');
    return evalRunId ? `已删除用例，保留运行 ${evalRunId}` : '已删除用例';
  });
}

/* ------------------------------------------------------------------ */
/* 分组 devices：手机控制（无设备优雅）                                */
/* ------------------------------------------------------------------ */

async function testDevices() {
  await check('devices', 'GET /api/devices/status：ADB 状态结构 + 无设备优雅', async () => {
    const status = await getJson('/api/devices/status');
    assert(typeof status.adbAvailable === 'boolean', 'devices.status.adbAvailable 应为布尔值');
    assertArray(status.devices, 'devices.status.devices');
    assertArray(status.lanUrls, 'devices.status.lanUrls');
    assert(status.guide, 'devices.status 缺少 guide 引导');
    for (const d of status.devices) assert(d.serial && d.state, '设备项缺少 serial/state');
    return `adbAvailable=${status.adbAvailable} devices=${status.devices.length} lanUrls=${status.lanUrls.length}`;
  });

  await check('devices', 'POST /api/devices/refresh 正常返回', async () => {
    const refreshed = await postJson('/api/devices/refresh', {});
    assert(typeof refreshed.adbAvailable === 'boolean', 'refresh 返回缺少 adbAvailable');
    assertArray(refreshed.devices, 'refresh.devices');
    return `adbAvailable=${refreshed.adbAvailable} devices=${refreshed.devices.length}`;
  });

  await check('devices', '无设备时 info 接口返回中文 JSON 错误（非 500 崩溃）', async () => {
    const res = await call('GET', '/api/devices/smoke-none/info');
    assert(res.status >= 400 && res.status < 600, `期望非 2xx，实际 ${res.status}`);
    assert(res.data && typeof res.data.error === 'string' && res.data.error.length > 0, '错误响应缺少 error 字段');
    assert(res.data.ok === false || res.data.error, '错误响应应标识 ok:false');
    let chinese = false;
    try {
      chinese = /[\u4e00-\u9fa5]/.test(res.data.error);
    } catch {
      chinese = false;
    }
    assert(chinese, `错误信息应为中文：${res.data.error}`);
    return `HTTP ${res.status}：${res.data.error.slice(0, 60)}`;
  });

  await check('devices', '无设备时截图接口返回 JSON 错误（不是坏 PNG）', async () => {
    const res = await call('GET', '/api/devices/smoke-none/screenshot');
    assert(res.status >= 400 && res.status < 600, `期望非 2xx，实际 ${res.status}`);
    const contentType = String(res.headers.get('content-type') || '');
    assert(!contentType.includes('image/png'), `无设备时不应返回 PNG（实际 ${contentType}）`);
    assert(res.data && typeof res.data.error === 'string', '截图错误响应缺少 error');
    return `HTTP ${res.status}：${res.data.error.slice(0, 60)}`;
  });
}

/* ------------------------------------------------------------------ */
/* 分组 security：安全                                                  */
/* ------------------------------------------------------------------ */

function envSecrets() {
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return [];
  const secrets = [];
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET)[A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/i);
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    if (value.length >= 20) secrets.push({ name: match[1], value });
  }
  return secrets;
}

async function testSecurity() {
  await check('security', '接口响应不包含任何完整 API Key', async () => {
    const secrets = envSecrets();
    if (!secrets.length) return '未找到 .env 或未配置 Key，跳过扫描';
    const blob = seenBodies.join('\n');
    const leaked = secrets.filter((s) => blob.includes(s.value)).map((s) => s.name);
    assert(leaked.length === 0, `疑似泄露完整 API Key：${leaked.join(', ')}`);
    return `已扫描 ${secrets.length} 个 Key / ${seenBodies.length} 个响应体`;
  });

  await check('security', '错误响应为中文 JSON（404 等）', async () => {
    const res = await call('GET', '/api/runs/not-exist-smoke');
    assertEqual(res.status, 404, '/api/runs/:id 不存在时状态码');
    assert(res.data && typeof res.data.error === 'string', '404 响应缺少 error 字段');
    assert(/[\u4e00-\u9fa5]/.test(res.data.error), `404 错误信息应为中文：${res.data.error}`);
    const promptRes = await call('GET', '/api/prompts/not-exist-smoke');
    assertEqual(promptRes.status, 404, '/api/prompts/:key 不存在时状态码');
    assert(/[\u4e00-\u9fa5]/.test(promptRes.data.error || ''), '提示词 404 错误信息应为中文');
    return '404 中文 JSON 正常';
  });
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

const GROUPS = [
  ['base', '基础与前端骨架', testBase],
  ['platform', '平台接口', testPlatform],
  ['cockpit', '公司运转台 / 本机 / 云电脑 / 联网搜索 / 集成', testCockpit],
  ['knowledge', '知识库', testKnowledge],
  ['memory', '记忆', testMemory],
  ['uploads', '上传', testUploads],
  ['chat', '真实对话与团队', testChat],
  ['evals', '评测', testEvals],
  ['devices', '设备桥', testDevices],
  ['security', '安全', testSecurity],
];

async function main() {
  console.log('');
  console.log(`${C.bold}AI Native Studio · 端到端冒烟测试${C.reset}`);
  console.log(`  目标地址: ${C.cyan}${BASE}${C.reset}`);
  if (ONLY) console.log(`  仅执行分组: ${[...ONLY].join(', ')}`);
  console.log(`  超时设置: chat=${TIMEOUTS.chat}ms team=${TIMEOUTS.team}ms eval=${TIMEOUTS.eval}ms`);
  console.log('');

  // 先探测服务是否可达，避免一串无意义的连接错误
  try {
    const probe = await call('GET', '/api/health');
    if (probe.status !== 200) {
      console.error(`${C.red}服务可达但 /api/health 返回 HTTP ${probe.status}${C.reset}`);
      process.exitCode = 2;
      return;
    }
  } catch (err) {
    console.error(`${C.red}${err.message}${C.reset}`);
    process.exitCode = 2;
    return;
  }

  const startedAt = Date.now();
  for (const [group, title, fn] of GROUPS) {
    if (ONLY && !ONLY.has(group)) continue;
    console.log(`${C.bold}◆ ${title}（${group}）${C.reset}`);
    try {
      await fn();
    } catch (err) {
      // 某个分组初始化失败不应中断其他分组
      results.push({ group, name: `${title} 分组执行异常`, status: 'FAIL', note: String(err?.message || err), ms: 0 });
      console.log(`  ${C.red}FAIL${C.reset} ${title} 分组执行异常：${err?.message || err}`);
    }
    console.log('');
  }

  const elapsed = Date.now() - startedAt;
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL');
  const warned = results.filter((r) => r.status === 'WARN');
  const total = passed + failed.length + warned.length;

  console.log('──────────────────────────────────────────────────────────────');
  console.log(`${C.bold}冒烟结果汇总${C.reset}  共 ${total} 项 · ${C.green}通过 ${passed}${C.reset} · ${failed.length ? C.red : ''}失败 ${failed.length}${C.reset} · ${warned.length ? C.yellow : ''}警告 ${warned.length}${C.reset} · 用时 ${(elapsed / 1000).toFixed(1)}s`);
  if (failed.length) {
    console.log('');
    console.log(`${C.red}失败项：${C.reset}`);
    for (const item of failed) console.log(`  ✗ [${item.group}] ${item.name}\n      ${item.note}`);
  }
  if (warned.length) {
    console.log('');
    console.log(`${C.yellow}警告项：${C.reset}`);
    for (const item of warned) console.log(`  ! [${item.group}] ${item.name}\n      ${item.note}`);
  }
  console.log('');
  if (!failed.length) {
    console.log(`${C.green}${C.bold}✓ 全部冒烟项通过${C.reset}  （${passed}/${total}）`);
    process.exitCode = 0;
  } else {
    console.log(`${C.red}${C.bold}✗ 冒烟失败 ${failed.length} 项${C.reset}，请查看上方失败原因。`);
    process.exitCode = 1;
  }
  console.log('');
}

main().catch((err) => {
  console.error(`${C.red}冒烟执行异常：${err?.stack || err}${C.reset}`);
  process.exitCode = 1;
});
