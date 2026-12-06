/**
 * trace.mjs — traces 集合写入助手（T1 写，T2 可观测读取）。
 *
 * 约定：每个 run 至少一条 kind='run'；每次 LLM/工具/审批/检索/记忆/团队动作各一条。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { nowIso } from './util.mjs';

/**
 * 记录一条 trace。
 * @param {object} doc
 */
export function recordTrace(doc = {}) {
  try {
    const startedAt = doc.startedAt || nowIso();
    const endedAt = doc.endedAt || (doc.status && doc.status !== 'pending' ? startedAt : null);
    const durationMs =
      doc.durationMs ??
      (endedAt ? Math.max(0, new Date(endedAt).getTime() - new Date(startedAt).getTime()) : 0);
    const record = {
      id: doc.id || newId('trc'),
      runId: doc.runId || null,
      kind: doc.kind || 'run',
      name: doc.name || doc.kind || 'trace',
      status: doc.status || 'ok',
      startedAt,
      endedAt,
      durationMs,
      providerId: doc.providerId || null,
      modelId: doc.modelId || null,
      usage: doc.usage || null,
      costUsd: doc.costUsd ?? 0,
      error: doc.error || null,
      meta: doc.meta ?? null,
      ...doc,
    };
    // ...doc 覆盖了计算值，重新兜底一次，确保关键字段存在
    record.id = record.id || newId('trc');
    record.status = record.status || 'ok';
    return db.collection(COLLECTIONS.traces).insert(record);
  } catch (err) {
    console.warn(`[trace] 写入失败: ${err.message}`);
    return null;
  }
}

/** 开始一条 pending trace，返回 trace id（结束用 endTrace） */
export function startTrace(doc = {}) {
  const startedAt = nowIso();
  const record = recordTrace({ ...doc, status: 'pending', startedAt, endedAt: null, durationMs: 0 });
  return record?.id || null;
}

/** 结束一条 trace */
export function endTrace(id, patch = {}) {
  if (!id) return null;
  try {
    const col = db.collection(COLLECTIONS.traces);
    const current = col.get(id);
    if (!current) return null;
    const endedAt = patch.endedAt || nowIso();
    const durationMs =
      patch.durationMs ??
      Math.max(0, new Date(endedAt).getTime() - new Date(current.startedAt || endedAt).getTime());
    return col.update(id, { ...patch, endedAt, durationMs, status: patch.status || 'ok' });
  } catch (err) {
    console.warn(`[trace] 更新失败: ${err.message}`);
    return null;
  }
}

/** 查询某 run 的 traces（按开始时间升序） */
export function listTracesByRun(runId, { kind, status, limit = 500 } = {}) {
  let docs = db.collection(COLLECTIONS.traces).find((d) => d.runId === runId);
  if (kind) docs = docs.filter((d) => d.kind === kind);
  if (status) docs = docs.filter((d) => d.status === status);
  docs.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  return docs.slice(0, limit);
}
