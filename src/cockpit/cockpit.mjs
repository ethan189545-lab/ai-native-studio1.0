/**
 * cockpit.mjs — 公司运转台聚合 API 数据层（T7，契约 CONTRACT2 §5）。
 *
 * 原则：
 *   1. 所有数字来自真实集合（runs / llm_calls / tool_calls / traces / kb_* / sessions / eval_runs / feedback / approvals），
 *      无数据即 0，绝不编造业务数字；
 *   2. 任务归属按「团队模式 → CEO；否则关键词/工具命中 → 对应 Agent；兜底助理」粗略推断，tasks[].inferred 标注；
 *   3. 无法精确归属的全局指标，在 kpi[].label 里写清口径（如「全局工具调用」）；
 *   4. 本机信息复用 machine/local.mjs（5s 缓存），集成状态复用 notify / web-search 模块，任何子模块失败都降级不抛错。
 */
import { roleChain } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { getLocalInfo } from '../machine/local.mjs';
import { getChannelStatus, getIntegrationSettings } from '../notify/notify.mjs';
import { webSearchStatus } from '../search/web-search.mjs';
import { listPendingApprovals } from '../agent/approvals.mjs';
import { AGENTS, AGENT_BY_ID, COMPANY, EDGES } from './agents.data.mjs';

function parseTime(value) {
  const ts = Date.parse(String(value || ''));
  return Number.isFinite(ts) ? ts : 0;
}

function byTimeDesc(a, b) {
  return parseTime(b.createdAt || b.updatedAt || b.startedAt) - parseTime(a.createdAt || a.updatedAt || a.startedAt);
}

function round(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function clampPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function truncate(value, max = 80) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 本地时区 ISO 字符串，例如 2026-12-06T17:10:00+08:00 */
export function localIsoString(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(offsetMin / 60)}:${pad(offsetMin % 60)}`
  );
}

function median(values) {
  const list = (values || []).map(Number).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (!list.length) return 0;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function resolveModel(role) {
  try {
    const chain = roleChain(role);
    const pick = chain.find((item) => !item.provider?.restricted) || chain[0];
    return { providerId: pick.providerId, modelId: pick.modelId };
  } catch {
    return { providerId: null, modelId: null };
  }
}

function runTokens(run) {
  const usage = run?.usage || {};
  const total = Number(usage.totalTokens);
  if (Number.isFinite(total)) return total;
  return (Number(usage.promptTokens) || 0) + (Number(usage.completionTokens) || 0);
}

function runCost(run) {
  const cost = Number(run?.usage?.costUsd);
  return Number.isFinite(cost) ? cost : 0;
}

/** 粗略归属：团队模式 → CEO；否则关键词命中最多者；兜底助理 */
export function attributeRunToAgent(run, agents = AGENTS) {
  if (!run) return 'assistant';
  if (run.mode === 'team') return 'ceo';
  const haystack = [
    run.input || '',
    run.plan?.summary || '',
    ...(run.plan?.steps || []).map((step) => `${step.title || ''} ${step.detail || ''}`),
  ]
    .join(' ')
    .toLowerCase();
  let bestId = 'assistant';
  let bestScore = 0;
  for (const agent of agents) {
    if (agent.id === 'ceo') continue;
    let score = 0;
    for (const keyword of agent.keywords || []) {
      if (haystack.includes(String(keyword).toLowerCase())) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = agent.id;
    }
  }
  return bestId;
}

function taskStatusOf(run, pendingRunIds) {
  if (run.status === 'running') return pendingRunIds.has(run.id) ? 'awaiting_approval' : 'running';
  if (run.status === 'failed') return 'done';
  return 'done';
}

function buildTasks(runs, pendingRunIds, limit = 12) {
  return runs
    .slice()
    .sort(byTimeDesc)
    .slice(0, limit)
    .map((run) => {
      const agent = attributeRunToAgent(run);
      return {
        id: run.id,
        title: truncate(run.input || run.plan?.summary || '未命名任务', 80),
        status: taskStatusOf(run, pendingRunIds),
        agent,
        priority: run.status === 'running' ? 'high' : run.status === 'failed' ? 'high' : 'normal',
        updatedAt: run.updatedAt || run.endedAt || run.startedAt || run.createdAt || new Date().toISOString(),
        runId: run.id,
        inferred: true,
      };
    });
}

const TRACE_TYPE_MAP = {
  run: { type: 'run', tone: 'info' },
  tool: { type: 'tool', tone: 'ok' },
  approval: { type: 'approval', tone: 'warn' },
};

function buildTimeline({ traces, feedback, evalRuns, integrations, limit = 20 }) {
  const items = [];
  for (const trace of traces) {
    const mapping = TRACE_TYPE_MAP[trace.kind];
    if (!mapping) continue;
    let text = '';
    let tone = mapping.tone;
    if (trace.kind === 'tool') {
      text = `工具 ${trace.name || '未知'} ${trace.status === 'ok' ? '执行完成' : trace.status === 'error' ? '执行失败' : trace.status || ''}`;
      if (trace.status === 'error') tone = 'err';
      if (Number.isFinite(Number(trace.durationMs)) && Number(trace.durationMs) > 0) text += `（${round(trace.durationMs)}ms）`;
    } else if (trace.kind === 'approval') {
      text = `审批：${trace.name || '未知工具'} ${trace.status === 'ok' ? '已批准' : '未通过'}`;
      if (trace.status !== 'ok') tone = 'warn';
    } else {
      text = `运行${trace.status === 'ok' ? '完成' : trace.status === 'error' ? '失败' : trace.status || '更新'}`;
      if (trace.name && trace.name !== 'agent.run') text += `：${truncate(trace.name, 30)}`;
      if (trace.status === 'error') tone = 'err';
    }
    items.push({
      ts: trace.endedAt || trace.startedAt || trace.createdAt || new Date().toISOString(),
      type: mapping.type,
      text,
      tone,
    });
  }
  for (const item of feedback) {
    const rating = String(item.rating || '');
    items.push({
      ts: item.createdAt || new Date().toISOString(),
      type: 'feedback',
      text: rating === 'up' ? '收到一条正向反馈' : rating === 'correction' ? '收到一条纠错反馈' : '收到一条负向反馈',
      tone: rating === 'up' ? 'ok' : 'warn',
    });
  }
  for (const item of evalRuns) {
    const passRate = Number(item.summary?.passRate);
    items.push({
      ts: item.finishedAt || item.createdAt || new Date().toISOString(),
      type: 'eval',
      text: `评测 ${item.status === 'done' ? `完成，通过率 ${Math.round((Number.isFinite(passRate) ? passRate : 0) * 100)}%` : item.status || '进行中'}`,
      tone: item.status === 'failed' ? 'err' : item.status === 'done' ? 'ok' : 'info',
    });
  }
  if (integrations?.updatedAt) {
    items.push({
      ts: integrations.updatedAt,
      type: 'integration',
      text: '消息集成配置已更新',
      tone: 'info',
    });
  }
  return items.sort((a, b) => parseTime(b.ts) - parseTime(a.ts)).slice(0, limit);
}

function buildSystem(local) {
  return {
    hostname: local?.hostname || '',
    platform: local?.platform || 'win32',
    cpuLoadPct: clampPct(local?.cpu?.loadPct),
    memUsedPct: clampPct(local?.memory?.usedPct),
    memTotalGB: round((Number(local?.memory?.totalBytes) || 0) / 1024 ** 3, 1),
    disks: (local?.disks || []).map((disk) => ({
      drive: disk.drive,
      sizeGB: round(disk.sizeGB, 1),
      freeGB: round(disk.freeGB, 1),
    })),
    topProcesses: (local?.topProcesses || []).slice(0, 5).map((proc) => ({
      name: proc.name,
      cpuPct: round(proc.cpuPct, 1),
      memMB: round(proc.memMB, 1),
    })),
    workspaceDir: local?.workspaceDir || '',
    adb: { available: Boolean(local?.adb?.available) },
  };
}

/** 聚合一次公司运转台数据 */
export async function getCockpitData() {
  const runs = db.collection(COLLECTIONS.runs).all();
  const llmCalls = db.collection(COLLECTIONS.llmCalls).all();
  const toolCalls = db.collection(COLLECTIONS.toolCalls).all();
  const traces = db.collection(COLLECTIONS.traces).all();
  const feedback = db.collection(COLLECTIONS.feedback).all();
  const evalRuns = db.collection(COLLECTIONS.evalRuns).all();

  const [local, channelStatus, integrations] = await Promise.all([
    getLocalInfo().catch(() => null),
    Promise.resolve(getChannelStatus()),
    Promise.resolve(getIntegrationSettings()),
  ]);
  const webSearch = await webSearchStatus().catch(() => ({ ok: false, providers: ['bing'], error: '联网搜索状态探测失败' }));

  let pendingRunIds = new Set();
  try {
    pendingRunIds = new Set(listPendingApprovals().map((item) => item.runId));
  } catch {
    /* 审批模块不可用时视为无待审批 */
  }

  // 按 Agent 归属 run
  const runsByAgent = new Map(AGENTS.map((agent) => [agent.id, []]));
  for (const run of runs) {
    const agentId = attributeRunToAgent(run);
    if (!runsByAgent.has(agentId)) runsByAgent.set(agentId, []);
    runsByAgent.get(agentId).push(run);
  }
  const toolCallsByRun = new Map();
  for (const call of toolCalls) {
    if (!call.runId) continue;
    if (!toolCallsByRun.has(call.runId)) toolCallsByRun.set(call.runId, []);
    toolCallsByRun.get(call.runId).push(call);
  }

  const totalRuns = runs.length;
  const totalToolCalls = toolCalls.length;
  const totalTokens = runs.reduce((sum, run) => sum + runTokens(run), 0);
  const totalCostRuns = runs.reduce((sum, run) => sum + runCost(run), 0);
  const totalCostLlm = llmCalls.reduce((sum, call) => sum + (Number(call.costUsd) || 0), 0);
  const doneDurations = runs
    .filter((run) => run.status === 'done')
    .map((run) => Number(run.durationMs))
    .filter((value) => Number.isFinite(value) && value > 0);

  const agents = AGENTS.filter((agent) => agent.id !== 'ceo').map((definition) => {
    const agentRuns = (runsByAgent.get(definition.id) || []).slice().sort(byTimeDesc);
    const latest = agentRuns[0] || null;
    const runIds = new Set(agentRuns.map((run) => run.id));
    const relatedCalls = toolCalls.filter((call) => runIds.has(call.runId));
    const okCalls = relatedCalls.filter((call) => call.status === 'ok').length;
    const successRate = relatedCalls.length ? `${Math.round((okCalls / relatedCalls.length) * 100)}%` : '0%';
    const model = resolveModel(definition.role);
    return {
      id: definition.id,
      name: definition.name,
      subtitle: definition.subtitle,
      icon: definition.icon,
      accent: definition.accent,
      status: 'online',
      providerId: model.providerId,
      modelId: model.modelId,
      headline: definition.headline || '待命中',
      kpi: [
        { label: '运行数', value: agentRuns.length },
        { label: '工具调用', value: relatedCalls.length },
        { label: '成功率', value: successRate },
      ],
      task: latest ? truncate(latest.input || latest.plan?.summary || '未命名任务', 60) : '等待指令',
      lastActiveAt: latest ? latest.updatedAt || latest.endedAt || latest.startedAt || latest.createdAt : null,
      runs: agentRuns.length,
      tokens: agentRuns.reduce((sum, run) => sum + runTokens(run), 0),
      costUsd: round(agentRuns.reduce((sum, run) => sum + runCost(run), 0), 6),
    };
  });

  const ceoDefinition = AGENT_BY_ID.get('ceo');
  const ceoModel = resolveModel(ceoDefinition?.role || 'planner');
  const ceoRuns = (runsByAgent.get('ceo') || []).slice().sort(byTimeDesc);
  const latestRun = runs.slice().sort(byTimeDesc)[0] || null;
  const ceo = {
    id: 'ceo',
    name: ceoDefinition?.name || 'CEO Agent',
    subtitle: ceoDefinition?.subtitle || '整体调度 · 拆解目标',
    icon: ceoDefinition?.icon || 'spark',
    accent: ceoDefinition?.accent || '#ff8a4c',
    status: 'online',
    providerId: ceoModel.providerId,
    modelId: ceoModel.modelId,
    headline: ceoDefinition?.headline || '全局调度',
    kpi: [
      { label: '团队总运行（全局口径）', value: totalRuns },
      { label: '全局工具调用', value: totalToolCalls },
      { label: '在线 Agent', value: AGENTS.length },
    ],
    task: latestRun ? truncate(latestRun.input || latestRun.plan?.summary || '未命名任务', 60) : '等待指令',
    lastActiveAt: latestRun ? latestRun.updatedAt || latestRun.endedAt || latestRun.startedAt || latestRun.createdAt : null,
    runs: ceoRuns.length,
    tokens: ceoRuns.reduce((sum, run) => sum + runTokens(run), 0),
    costUsd: round(ceoRuns.reduce((sum, run) => sum + runCost(run), 0), 6),
  };

  const approvalsCount = traces.filter((trace) => trace.kind === 'approval').length;
  const stats = {
    runs: totalRuns,
    llmCalls: llmCalls.length,
    toolCalls: totalToolCalls,
    costUsd: round(totalCostLlm || totalCostRuns, 6),
    p50: round(median(doneDurations)),
    approvals: approvalsCount,
  };

  const tasks = buildTasks(runs, pendingRunIds);
  const timeline = buildTimeline({
    traces: traces.slice().sort(byTimeDesc).slice(0, 160),
    feedback: feedback.slice().sort(byTimeDesc).slice(0, 20),
    evalRuns: evalRuns.slice().sort(byTimeDesc).slice(0, 20),
    integrations,
  });

  return {
    company: {
      name: COMPANY.name,
      tagline: COMPANY.tagline,
      onlineAgents: agents.length + 1,
      totalAgents: AGENTS.length,
      time: localIsoString(new Date()),
      uptimeSec: Math.round(process.uptime()),
    },
    system: buildSystem(local),
    integrations: {
      feishu: Boolean(channelStatus.feishu?.configured),
      wecom: Boolean(channelStatus.wecom?.configured),
      generic: Boolean(channelStatus.generic?.configured),
      webSearch: Boolean(webSearch?.ok),
    },
    ceo,
    agents,
    edges: EDGES.map((edge) => edge.slice()),
    tasks,
    timeline,
    stats,
  };
}
