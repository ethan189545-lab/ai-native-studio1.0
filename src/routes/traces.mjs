/**
 * routes/traces.mjs — 可观测性（轨迹 / 模型调用 / 工具调用 / 指标 / 审计链）。
 *
 * 说明：CONTRACT §1 的 T2 路由文件清单里没有单独的 audit.mjs / metrics.mjs，
 * 但 §4 要求 /api/metrics 与 /api/audit、/api/audit/export。可观测性相关接口统一
 * 注册在本文件（traces.mjs）中，服务启动时由 server.mjs 自动挂载。
 *
 * GET /api/traces?runId=&limit=&status=&kind=
 * GET /api/traces/:id
 * GET /api/llm-calls?runId=&limit=&providerId=&purpose=&status=
 * GET /api/tool-calls?runId=&limit=&status=&name=
 * GET /api/metrics?window=24h|7d|all
 * GET /api/audit?limit=&actor=&risk=&action=
 * GET /api/audit/export?limit=&actor=&risk=   -> JSONL 下载（text 响应）
 */
import { db, COLLECTIONS } from '../db.mjs';
import { listAudit, verifyAuditChain, appendAudit } from '../audit.mjs';
import { httpError } from '../platform/errors.mjs';
import { computeMetrics, parseWindow } from '../platform/metrics.mjs';

function parseLimit(raw, def = 100, max = 500) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

const byTimeDesc = (a, b) => {
  const ta = Date.parse(a.startedAt || a.createdAt || '') || 0;
  const tb = Date.parse(b.startedAt || b.createdAt || '') || 0;
  return tb - ta;
};
const byCreatedDesc = (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0);

export default function register(api) {
  api.get('/api/traces', async (ctx) => {
    const runId = ctx.query.get('runId');
    const status = ctx.query.get('status');
    const kind = ctx.query.get('kind');
    const limit = parseLimit(ctx.query.get('limit'), 100, 500);
    let items = db.collection(COLLECTIONS.traces).all();
    if (runId) items = items.filter((t) => t.runId === runId);
    if (status) items = items.filter((t) => t.status === status);
    if (kind) items = items.filter((t) => t.kind === kind);
    return items.sort(byTimeDesc).slice(0, limit);
  });

  api.get('/api/traces/:id', async (ctx) => {
    const trace = db.collection(COLLECTIONS.traces).get(ctx.params.id);
    if (!trace) throw httpError(404, `轨迹不存在：${ctx.params.id}`);
    return trace;
  });

  api.get('/api/llm-calls', async (ctx) => {
    const runId = ctx.query.get('runId');
    const providerId = ctx.query.get('providerId');
    const purpose = ctx.query.get('purpose');
    const status = ctx.query.get('status');
    const limit = parseLimit(ctx.query.get('limit'), 200, 1000);
    let items = db.collection(COLLECTIONS.llmCalls).all();
    if (runId) items = items.filter((c) => c.runId === runId);
    if (providerId) items = items.filter((c) => c.providerId === providerId);
    if (purpose) items = items.filter((c) => c.purpose === purpose);
    if (status) items = items.filter((c) => c.status === status);
    return items.sort(byCreatedDesc).slice(0, limit);
  });

  api.get('/api/tool-calls', async (ctx) => {
    const runId = ctx.query.get('runId');
    const status = ctx.query.get('status');
    const name = ctx.query.get('name');
    const limit = parseLimit(ctx.query.get('limit'), 200, 1000);
    let items = db.collection(COLLECTIONS.toolCalls).all();
    if (runId) items = items.filter((t) => t.runId === runId);
    if (status) items = items.filter((t) => t.status === status);
    if (name) items = items.filter((t) => t.name === name);
    return items.sort(byCreatedDesc).slice(0, limit);
  });

  api.get('/api/metrics', async (ctx) => {
    const windowKey = parseWindow(ctx.query.get('window'));
    return computeMetrics(windowKey);
  });

  api.get('/api/audit', async (ctx) => {
    const limit = parseLimit(ctx.query.get('limit'), 100, 1000);
    const items = listAudit({
      limit,
      actor: ctx.query.get('actor') || undefined,
      risk: ctx.query.get('risk') || undefined,
      action: ctx.query.get('action') || undefined,
    });
    const chain = verifyAuditChain();
    return {
      items,
      chain: {
        ok: Boolean(chain.ok),
        count: chain.count ?? 0,
        headHash: chain.headHash || '',
        ...(chain.ok ? {} : { brokenAt: chain.brokenAt, index: chain.index, reason: chain.reason }),
      },
    };
  });

  api.get('/api/audit/export', async (ctx) => {
    const limit = parseLimit(ctx.query.get('limit'), 8000, 8000);
    const actor = ctx.query.get('actor');
    const risk = ctx.query.get('risk');
    let docs = db.collection(COLLECTIONS.audit).all();
    if (actor) docs = docs.filter((d) => d.actor === actor);
    if (risk) docs = docs.filter((d) => d.risk === risk);
    docs = docs.slice(-limit);
    // 导出按时间正序，便于外部工具逐条重算哈希链
    const lines = docs.map((doc) => JSON.stringify(doc));
    const body = lines.length ? `${lines.join('\n')}\n` : '';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    appendAudit({
      actor: 'platform',
      action: 'audit.export',
      target: 'audit',
      detail: `导出审计日志 ${docs.length} 条（JSONL）`,
      risk: 'low',
    });
    ctx.res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="audit-${stamp}.jsonl"`,
      'Cache-Control': 'no-store',
    });
    ctx.res.end(body);
    return undefined;
  });
}
