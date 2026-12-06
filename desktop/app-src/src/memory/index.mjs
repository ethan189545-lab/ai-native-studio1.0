/**
 * memory/index.mjs — 长期记忆：CRUD + 召回 + 检索 + 注入格式化（契约 §5.8）。
 *
 * 记忆作用域：global（全局）/ task（任务）/ session（会话）。
 * 召回策略：BM25 风格的词法重合 + 重要度 + 时间衰减（不依赖 embeddings）。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { nowIso, clampNumber, truncate, safeJsonStringify } from '../agent/util.mjs';
import { tokenSet } from '../rag/tokenizer.mjs';

const SCOPES = new Set(['global', 'task', 'session']);
const KINDS = new Set(['preference', 'fact', 'decision', 'lesson', 'note']);
const STATUSES = new Set(['active', 'archived']);

function normalizeContent(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeDocInput(input = {}) {
  const content = normalizeContent(input.content);
  if (!content) throw Object.assign(new Error('记忆内容不能为空'), { status: 400 });
  if (content.length > 500) throw Object.assign(new Error('记忆内容过长（最多 500 字）'), { status: 400 });
  return {
    scope: SCOPES.has(input.scope) ? input.scope : 'global',
    kind: KINDS.has(input.kind) ? input.kind : 'fact',
    content,
    importance: clampNumber(input.importance, 1, 5, 3),
    sessionId: input.sessionId || null,
    runId: input.runId || null,
    source: input.source || 'manual',
    status: STATUSES.has(input.status) ? input.status : 'active',
  };
}

function findDuplicate(content) {
  const norm = normalizeContent(content).toLowerCase();
  return db
    .collection(COLLECTIONS.memories)
    .find((m) => m.status === 'active' && normalizeContent(m.content).toLowerCase() === norm)[0];
}

/**
 * 创建记忆；内容完全重复时合并（保留更高重要度）。
 * @returns {{memory:object, deduped:boolean}}
 */
export function createMemory(input = {}) {
  const col = db.collection(COLLECTIONS.memories);
  const data = normalizeDocInput(input);
  const duplicate = findDuplicate(data.content);
  if (duplicate) {
    const updated = col.update(duplicate.id, {
      importance: Math.max(Number(duplicate.importance) || 3, data.importance),
      updatedAt: nowIso(),
    });
    return { memory: updated || duplicate, deduped: true };
  }
  const memory = col.insert({ id: newId('mem'), ...data, createdAt: nowIso(), updatedAt: nowIso() });
  return { memory, deduped: false };
}

export function updateMemory(id, patch = {}) {
  const col = db.collection(COLLECTIONS.memories);
  const current = col.get(id);
  if (!current) return null;
  const next = { ...current, updatedAt: nowIso() };
  if (patch.content !== undefined) {
    const content = normalizeContent(patch.content);
    if (!content) throw Object.assign(new Error('记忆内容不能为空'), { status: 400 });
    next.content = truncate(content, 500);
  }
  if (patch.scope !== undefined && SCOPES.has(patch.scope)) next.scope = patch.scope;
  if (patch.kind !== undefined && KINDS.has(patch.kind)) next.kind = patch.kind;
  if (patch.importance !== undefined) next.importance = clampNumber(patch.importance, 1, 5, next.importance);
  if (patch.status !== undefined && STATUSES.has(patch.status)) next.status = patch.status;
  if (patch.sessionId !== undefined) next.sessionId = patch.sessionId || null;
  return col.update(id, next);
}

export function deleteMemory(id) {
  return db.collection(COLLECTIONS.memories).remove(id);
}

export function getMemory(id) {
  return db.collection(COLLECTIONS.memories).get(id) || null;
}

/**
 * 列表查询（管理页使用）。
 * @param {{scope?:string, q?:string, status?:string, sessionId?:string, limit?:number}} options
 */
export function listMemories({ scope, q, status, sessionId, limit = 200 } = {}) {
  let docs = db.collection(COLLECTIONS.memories).all();
  if (scope) docs = docs.filter((m) => m.scope === scope);
  if (status) docs = docs.filter((m) => m.status === status);
  if (sessionId) docs = docs.filter((m) => m.sessionId === sessionId || m.scope === 'global');
  if (q) {
    const query = String(q).toLowerCase();
    docs = docs.filter((m) => String(m.content || '').toLowerCase().includes(query));
  }
  docs.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  return docs.slice(0, Math.max(1, Number(limit) || 200));
}

function recencyScore(memory, now = Date.now()) {
  const stamp = memory.updatedAt || memory.createdAt;
  const time = stamp ? new Date(stamp).getTime() : now;
  const ageDays = Math.max(0, (now - time) / 86400000);
  return Math.max(0, 1 - ageDays / 90);
}

function scoreMemory(memory, queryTokens, now = Date.now()) {
  const importanceScore = clampNumber(memory.importance, 1, 5, 3) / 5;
  if (!queryTokens.size) {
    return 0.5 * importanceScore + 0.5 * recencyScore(memory, now);
  }
  const contentTokens = tokenSet(`${memory.content || ''} ${memory.kind || ''}`);
  let hit = 0;
  for (const token of queryTokens) if (contentTokens.has(token)) hit += 1;
  const overlapRatio = hit / queryTokens.size;
  return 0.65 * overlapRatio + 0.2 * importanceScore + 0.15 * recencyScore(memory, now);
}

/**
 * 记忆检索（/api/memory/search 与工具使用）。
 */
export function searchMemories({ query, scope = null, limit = 10 } = {}) {
  const now = Date.now();
  const queryTokens = tokenSet(query || '');
  let docs = db.collection(COLLECTIONS.memories).find((m) => m.status !== 'archived');
  if (scope) docs = docs.filter((m) => m.scope === scope);
  const scored = docs
    .map((m) => ({ ...m, score: Number(scoreMemory(m, queryTokens, now).toFixed(4)) }))
    .filter((m) => m.score > 0.05)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, Number(limit) || 10));
}

/**
 * 新 run 开始时的记忆召回：global + 当前会话 + 任务相关，最多 6 条。
 */
export function recallMemories({ query, sessionId = null, limit = 6 } = {}) {
  const now = Date.now();
  const queryTokens = tokenSet(query || '');
  const docs = db
    .collection(COLLECTIONS.memories)
    .find((m) => m.status !== 'archived')
    .filter((m) => {
      if (m.scope === 'global') return true;
      if (m.scope === 'session') return !sessionId || m.sessionId === sessionId || !m.sessionId;
      if (m.scope === 'task') return true;
      return false;
    });
  return docs
    .map((m) => ({ ...m, score: Number(scoreMemory(m, queryTokens, now).toFixed(4)) }))
    .filter((m) => (queryTokens.size ? m.score >= 0.1 : m.score >= 0.35))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Number(limit) || 6));
}

/** 记忆 -> prompt 注入文本 */
export function formatMemoriesForPrompt(items = []) {
  if (!items.length) return '';
  const kindLabels = { preference: '偏好', fact: '事实', decision: '决定', lesson: '经验', note: '备注' };
  return items
    .map((m, i) => `[记忆${i + 1}]（${kindLabels[m.kind] || '备注'}，重要度 ${m.importance || 3}/5）${m.content}`)
    .join('\n');
}

/** 记忆 -> memory.used 事件数据 */
export function toMemoryUsedItems(items = []) {
  return items.map((m) => ({ id: m.id, scope: m.scope, content: m.content }));
}

export function memoryStats() {
  const docs = db.collection(COLLECTIONS.memories).all();
  return {
    total: docs.length,
    active: docs.filter((m) => m.status !== 'archived').length,
    byScope: {
      global: docs.filter((m) => m.scope === 'global').length,
      task: docs.filter((m) => m.scope === 'task').length,
      session: docs.filter((m) => m.scope === 'session').length,
    },
  };
}

export { safeJsonStringify };
