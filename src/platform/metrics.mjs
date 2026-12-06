/**
 * metrics.mjs — 可观测性聚合（从 runs / llm_calls / tool_calls 真实聚合）。
 *
 * - totals：运行数、模型调用数、工具调用数、成功率、P50/P95 延迟、token、成本、降级、审批、拒绝、错误
 * - byProvider / byModel：调用量、token、成本、错误率、平均延迟
 * - series：按时间分桶（24h=1 小时桶；7d=6 小时桶；all=按天桶，超过 90 桶自动放大桶宽）
 */
import { db, COLLECTIONS } from '../db.mjs';
import { estimateCost } from '../config.mjs';
import { httpError } from './errors.mjs';

export const METRIC_WINDOWS = ['24h', '7d', 'all'];
const WINDOW_MS = { '24h': 24 * 3600 * 1000, '7d': 7 * 24 * 3600 * 1000 };
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const nowIso = () => new Date().toISOString();
const round = (n, d = 0) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

export function parseWindow(value) {
  const w = value || '24h';
  if (!METRIC_WINDOWS.includes(w)) {
    throw httpError(400, `window 参数无效：${w}（可选 24h / 7d / all）`);
  }
  return w;
}

function timeOf(doc) {
  const t = Date.parse(doc?.createdAt || doc?.startedAt || '');
  return Number.isFinite(t) ? t : NaN;
}

function inWindow(doc, since) {
  if (since === null) return true;
  const t = timeOf(doc);
  return Number.isFinite(t) && t >= since;
}

/** 排序后取分位数（P50/P95），空数组返回 0 */
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** 单条 llm_calls 的 token 与成本（costUsd 缺失时用目录单价兜底估算） */
function usageOf(call) {
  const promptTokens = Number(call.promptTokens) || 0;
  const completionTokens = Number(call.completionTokens) || 0;
  const totalTokens = Number(call.totalTokens) || promptTokens + completionTokens;
  let costUsd = Number(call.costUsd);
  if (!Number.isFinite(costUsd)) {
    costUsd = estimateCost(call.providerId, call.modelId, { promptTokens, completionTokens });
  }
  return { promptTokens, completionTokens, totalTokens, costUsd: Number.isFinite(costUsd) ? costUsd : 0 };
}

/** 审批/拒绝数：优先用 tool_calls 的 approvedBy，缺失时回退到审计日志里的审批动作 */
function countApprovals(toolCalls, auditItems) {
  let approvals = toolCalls.filter((t) => Boolean(t.approvedBy)).length;
  let denials = toolCalls.filter(
    (t) => t.status === 'denied' || /deny|denied|reject/i.test(String(t.approvedBy || '')),
  ).length;
  if (approvals === 0) {
    approvals = auditItems.filter((a) => /approval/i.test(String(a.action || '')) && /approve/i.test(String(a.action || ''))).length;
    if (approvals === 0) {
      approvals = auditItems.filter((a) => /^approval\./i.test(String(a.action || ''))).length;
    }
  }
  if (denials === 0) {
    denials = auditItems.filter((a) => /deny|denied|reject/i.test(String(a.action || ''))).length;
  }
  return { approvals, denials };
}

/** 生成分桶计划 */
function buildBuckets(windowKey, calls) {
  const now = Date.now();
  if (windowKey === '24h') {
    const bucketMs = HOUR;
    const anchor = Math.floor(now / bucketMs) * bucketMs;
    const count = 24;
    return { bucketMs, start: anchor - (count - 1) * bucketMs, count };
  }
  if (windowKey === '7d') {
    const bucketMs = 6 * HOUR;
    const anchor = Math.floor(now / bucketMs) * bucketMs;
    const count = 28;
    return { bucketMs, start: anchor - (count - 1) * bucketMs, count };
  }
  // all：从最早一条 llm 调用开始按天分桶，最多 90 个桶
  const times = calls.map(timeOf).filter(Number.isFinite);
  if (!times.length) return null;
  const earliest = Math.min(...times);
  let bucketMs = DAY;
  let start = Math.floor(earliest / bucketMs) * bucketMs;
  let count = Math.floor((now - start) / bucketMs) + 1;
  if (count > 90) {
    bucketMs = Math.ceil(count / 90) * DAY;
    start = Math.floor(earliest / bucketMs) * bucketMs;
    count = Math.floor((now - start) / bucketMs) + 1;
  }
  return { bucketMs, start, count: Math.max(1, count) };
}

/**
 * 计算指标。
 * @param {string} windowKey 24h | 7d | all
 */
export function computeMetrics(windowKey = '24h') {
  const key = parseWindow(windowKey);
  const now = Date.now();
  const since = WINDOW_MS[key] ? now - WINDOW_MS[key] : null;

  const runsAll = db.collection(COLLECTIONS.runs).all();
  const llmAll = db.collection(COLLECTIONS.llmCalls).all();
  const toolAll = db.collection(COLLECTIONS.toolCalls).all();
  const auditAll = db.collection(COLLECTIONS.audit).all();

  const runs = runsAll.filter((r) => inWindow(r, since));
  const calls = llmAll.filter((c) => inWindow(c, since));
  const toolCalls = toolAll.filter((t) => inWindow(t, since));
  const auditItems = auditAll.filter((a) => inWindow(a, since));

  // ---- 延迟 ----
  const latencies = calls
    .map((c) => Number(c.latencyMs) || 0)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const avgLatencyMs = latencies.length ? round(latencies.reduce((n, v) => n + v, 0) / latencies.length) : 0;
  const p50 = round(percentile(latencies, 50));
  const p95 = round(percentile(latencies, 95));

  // ---- token / 成本 ----
  let tokens = 0;
  let costUsd = 0;
  let llmErrors = 0;
  let fallbacks = 0;
  const byProviderMap = new Map();
  const byModelMap = new Map();

  for (const call of calls) {
    const u = usageOf(call);
    tokens += u.totalTokens;
    costUsd += u.costUsd;
    const isError = call.status === 'error';
    if (isError) llmErrors += 1;
    if (call.status === 'fallback_skipped') fallbacks += 1;

    const pKey = call.providerId || 'unknown';
    if (!byProviderMap.has(pKey)) {
      byProviderMap.set(pKey, { providerId: pKey, calls: 0, errorCalls: 0, tokens: 0, costUsd: 0, latencySum: 0, latencyCount: 0 });
    }
    const p = byProviderMap.get(pKey);
    p.calls += 1;
    if (isError) p.errorCalls += 1;
    p.tokens += u.totalTokens;
    p.costUsd += u.costUsd;
    if (Number(call.latencyMs) > 0) {
      p.latencySum += Number(call.latencyMs);
      p.latencyCount += 1;
    }

    const mKey = `${call.providerId || 'unknown'}:${call.modelId || 'unknown'}`;
    if (!byModelMap.has(mKey)) {
      byModelMap.set(mKey, {
        providerId: call.providerId || 'unknown',
        modelId: call.modelId || 'unknown',
        calls: 0,
        errorCalls: 0,
        tokens: 0,
        costUsd: 0,
        latencySum: 0,
        latencyCount: 0,
      });
    }
    const m = byModelMap.get(mKey);
    m.calls += 1;
    if (isError) m.errorCalls += 1;
    m.tokens += u.totalTokens;
    m.costUsd += u.costUsd;
    if (Number(call.latencyMs) > 0) {
      m.latencySum += Number(call.latencyMs);
      m.latencyCount += 1;
    }
  }

  const finalize = (entry) => ({
    providerId: entry.providerId,
    ...(entry.modelId ? { modelId: entry.modelId } : {}),
    calls: entry.calls,
    tokens: entry.tokens,
    costUsd: round(entry.costUsd, 6),
    errorRate: entry.calls ? round(entry.errorCalls / entry.calls, 4) : 0,
    errorCalls: entry.errorCalls,
    avgLatencyMs: entry.latencyCount ? round(entry.latencySum / entry.latencyCount) : 0,
  });

  const byProvider = [...byProviderMap.values()].map(finalize).sort((a, b) => b.calls - a.calls);
  const byModel = [...byModelMap.values()].map(finalize).sort((a, b) => b.calls - a.calls);

  // ---- 运行成功率 ----
  const completedRuns = runs.filter((r) => ['done', 'failed', 'cancelled'].includes(r.status));
  const doneRuns = completedRuns.filter((r) => r.status === 'done').length;
  const failedRuns = completedRuns.filter((r) => r.status === 'failed').length;
  const successRate = completedRuns.length ? round(doneRuns / completedRuns.length, 4) : 0;

  // ---- 工具调用错误 / 审批 ----
  const toolErrors = toolCalls.filter((t) => t.status === 'error' || t.status === 'timeout').length;
  const { approvals, denials } = countApprovals(toolCalls, auditItems);

  // ---- 时间序列 ----
  const plan = buildBuckets(key, calls);
  let series = [];
  if (plan && calls.length) {
    const buckets = Array.from({ length: plan.count }, (_, i) => ({
      ts: new Date(plan.start + i * plan.bucketMs).toISOString(),
      calls: 0,
      tokens: 0,
      costUsd: 0,
      errors: 0,
    }));
    for (const call of calls) {
      const t = timeOf(call);
      if (!Number.isFinite(t)) continue;
      const idx = Math.floor((t - plan.start) / plan.bucketMs);
      if (idx < 0 || idx >= buckets.length) continue;
      const u = usageOf(call);
      buckets[idx].calls += 1;
      buckets[idx].tokens += u.totalTokens;
      buckets[idx].costUsd += u.costUsd;
      if (call.status === 'error') buckets[idx].errors += 1;
    }
    series = buckets.map((b) => ({
      ts: b.ts,
      calls: b.calls,
      tokens: b.tokens,
      costUsd: round(b.costUsd, 6),
      errorRate: b.calls ? round(b.errors / b.calls, 4) : 0,
    }));
  }

  return {
    window: key,
    range: { from: since ? new Date(since).toISOString() : null, to: nowIso() },
    totals: {
      runs: runs.length,
      llmCalls: calls.length,
      toolCalls: toolCalls.length,
      successRate,
      avgLatencyMs,
      p50,
      p95,
      tokens,
      costUsd: round(costUsd, 6),
      fallbacks,
      approvals,
      denials,
      errors: failedRuns + llmErrors + toolErrors,
      doneRuns,
      failedRuns,
    },
    byProvider,
    byModel,
    series,
    generatedAt: nowIso(),
  };
}

/** 全量成本（跨窗口），能力矩阵等场景使用 */
export function totalCostUsd() {
  return round(
    db.collection(COLLECTIONS.llmCalls).all().reduce((sum, call) => sum + usageOf(call).costUsd, 0),
    6,
  );
}
