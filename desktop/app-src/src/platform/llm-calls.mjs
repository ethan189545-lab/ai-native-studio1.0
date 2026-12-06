/**
 * llm-calls.mjs — 平台层模型调用记账（评测 / 模型测试 / 提示词优化共用）。
 *
 * T1 的 router 负责运行时调用记账；平台层自己发起的真实 LLM 调用也应写入
 * llm_calls，这样 /api/metrics 与成本统计才不会漏掉评测与测试开销。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { estimateCost } from '../config.mjs';

/**
 * 写入一条 llm_calls 记录（与 CONTRACT §3 的 schema 对齐）。
 * @param {object} p
 * @param {string|null} p.runId        关联 run（平台调用一般为 null）
 * @param {string|null} p.evalRunId    关联评测运行（扩展字段，便于评测页溯源）
 * @param {string} p.purpose           plan|execute|compose|critic|memory|title|team|eval|test|rerank
 * @param {string} p.providerId
 * @param {string} p.modelId
 * @param {'ok'|'error'|'fallback_skipped'} p.status
 * @param {object|null} p.result       llm/client.chat 的返回（含 usage / latencyMs）
 * @param {string|null} p.error
 * @param {number} p.attempt
 */
export function recordLlmCall({
  runId = null,
  evalRunId = null,
  purpose = 'test',
  providerId,
  modelId,
  status = 'ok',
  result = null,
  error = null,
  attempt = 1,
}) {
  const usage = result?.usage || {};
  const promptTokens = usage.promptTokens || 0;
  const completionTokens = usage.completionTokens || 0;
  const totalTokens = usage.totalTokens || promptTokens + completionTokens;
  const latencyMs = Math.max(0, Math.round(result?.latencyMs || 0));
  const costUsd = status === 'ok' ? estimateCost(providerId, modelId, usage) : 0;
  const doc = {
    id: newId('llm'),
    runId,
    evalRunId,
    purpose,
    providerId,
    modelId,
    status,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd,
    latencyMs,
    attempt,
    createdAt: new Date().toISOString(),
  };
  if (error) doc.error = String(error).slice(0, 600);
  try {
    return db.collection(COLLECTIONS.llmCalls).insert(doc);
  } catch (err) {
    // 记账失败绝不能影响主流程
    console.warn('[platform] llm_calls 写入失败:', err.message);
    return doc;
  }
}
