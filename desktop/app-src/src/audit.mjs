/**
 * audit.mjs — 哈希链审计日志（防篡改证据链）。
 * 每条记录包含 prevHash 与 sha256 摘要，可验证整条链是否被篡改。
 */
import { createHash } from 'node:crypto';
import { db, COLLECTIONS } from './db.mjs';
import { newId } from './store.mjs';

const MAX_AUDIT = 8000;

/** 稳定序列化：对象 key 排序，避免存储层字段顺序变化导致哈希漂移 */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function chainHash(record, prevHash) {
  return createHash('sha256')
    .update(stableStringify({ ...record, prevHash }))
    .digest('hex')
    .slice(0, 40);
}

export function appendAudit({ actor = 'system', action, target = '', detail = '', risk = 'low', runId = null, meta = null } = {}) {
  const col = db.collection(COLLECTIONS.audit);
  const all = col.all();
  const prev = all.length ? all[all.length - 1] : null;
  const prevHash = prev?.hash || 'GENESIS';
  const record = {
    id: newId('aud'),
    runId,
    actor,
    action,
    target,
    detail: typeof detail === 'string' ? detail.slice(0, 2000) : '',
    risk,
    meta,
    prevHash,
  };
  const full = { ...record, createdAt: new Date().toISOString() };
  full.hash = chainHash(full, prevHash);
  col.insert(full);
  if (col.count() > MAX_AUDIT) {
    const docs = col.all();
    col.replaceAll(docs.slice(docs.length - MAX_AUDIT));
  }
  return full;
}

export function verifyAuditChain() {
  const docs = db.collection(COLLECTIONS.audit).all();
  let prevHash = 'GENESIS';
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const { hash, ...rest } = doc;
    if (doc.prevHash !== prevHash) return { ok: false, brokenAt: doc.id, index: i, reason: 'prevHash 不匹配' };
    const expect = chainHash(rest, prevHash);
    if (expect !== hash) return { ok: false, brokenAt: doc.id, index: i, reason: '内容摘要不匹配' };
    prevHash = hash;
  }
  return { ok: true, count: docs.length, headHash: prevHash };
}

export function listAudit({ limit = 100, actor, action, risk, runId } = {}) {
  let docs = db.collection(COLLECTIONS.audit).all();
  if (actor) docs = docs.filter((d) => d.actor === actor);
  if (action) docs = docs.filter((d) => d.action === action);
  if (risk) docs = docs.filter((d) => d.risk === risk);
  if (runId) docs = docs.filter((d) => d.runId === runId);
  return docs.slice(-limit).reverse();
}
