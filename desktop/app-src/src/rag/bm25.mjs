/**
 * bm25.mjs — 常驻内存的 BM25 词法索引（契约 §5.7：无 embeddings，使用 BM25）。
 *
 * 启动时从 kb_chunks 集合重建；文档增删时增量更新；提供带 score 的 topK 检索。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { tokenize } from './tokenizer.mjs';

const K1 = 1.4;
const B = 0.75;

/** @type {{entries:Map<string,object>, df:Map<string,number>, totalLen:number, builtAt:number}|null} */
let state = null;

function emptyState() {
  return { entries: new Map(), df: new Map(), totalLen: 0, builtAt: 0 };
}

function makeEntry(chunk) {
  const titleTokens = tokenize(chunk.title || '');
  const bodyTokens = tokenize(chunk.text || '');
  // 标题权重 ×2，提升按标题命中的召回
  const tokens = [...titleTokens, ...titleTokens, ...bodyTokens];
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return {
    id: chunk.id,
    docId: chunk.docId || null,
    collectionId: chunk.collectionId || null,
    title: chunk.title || '',
    text: chunk.text || '',
    index: chunk.index ?? 0,
    tf,
    len: tokens.length || 1,
  };
}

function addEntry(entry) {
  state.entries.set(entry.id, entry);
  state.totalLen += entry.len;
  for (const term of entry.tf.keys()) state.df.set(term, (state.df.get(term) || 0) + 1);
}

function removeEntry(id) {
  const entry = state.entries.get(id);
  if (!entry) return false;
  state.entries.delete(id);
  state.totalLen -= entry.len;
  for (const term of entry.tf.keys()) {
    const next = (state.df.get(term) || 0) - 1;
    if (next <= 0) state.df.delete(term);
    else state.df.set(term, next);
  }
  return true;
}

/** 从持久化 kb_chunks 全量重建索引 */
export function rebuildIndex() {
  state = emptyState();
  const chunks = db.collection(COLLECTIONS.chunks).all();
  for (const chunk of chunks) {
    if (!chunk?.id) continue;
    addEntry(makeEntry(chunk));
  }
  state.builtAt = Date.now();
  return getIndexStats();
}

export function ensureIndex() {
  if (!state) rebuildIndex();
  return state;
}

/** 增量索引新块（文档新增/重建时调用） */
export function indexChunks(chunks) {
  ensureIndex();
  const added = [];
  for (const chunk of chunks || []) {
    if (!chunk?.id) continue;
    removeEntry(chunk.id);
    const entry = makeEntry(chunk);
    addEntry(entry);
    added.push(entry.id);
  }
  return added.length;
}

export function removeByDoc(docId) {
  ensureIndex();
  let removed = 0;
  for (const [id, entry] of [...state.entries]) {
    if (entry.docId === docId) {
      removeEntry(id);
      removed += 1;
    }
  }
  return removed;
}

export function removeByCollection(collectionId) {
  ensureIndex();
  let removed = 0;
  for (const [id, entry] of [...state.entries]) {
    if (entry.collectionId === collectionId) {
      removeEntry(id);
      removed += 1;
    }
  }
  return removed;
}

/**
 * BM25 检索。
 * @param {string} queryText
 * @param {{collectionIds?:string[]|null, topK?:number, minScore?:number}} options
 * @returns {{chunkId:string, docId:string, collectionId:string, title:string, text:string, index:number, score:number, normScore:number}[]}
 */
export function search(queryText, { collectionIds = null, topK = 5, minScore = 0.01 } = {}) {
  ensureIndex();
  const terms = tokenize(queryText);
  if (!terms.length || state.entries.size === 0) return [];

  const allowed =
    Array.isArray(collectionIds) && collectionIds.length ? new Set(collectionIds.map(String)) : null;
  const n = state.entries.size;
  const avgdl = state.totalLen / n || 1;

  const qtf = new Map();
  for (const t of terms) qtf.set(t, (qtf.get(t) || 0) + 1);

  const scored = [];
  for (const entry of state.entries.values()) {
    if (allowed && !allowed.has(String(entry.collectionId))) continue;
    let score = 0;
    for (const [term, qn] of qtf) {
      const f = entry.tf.get(term);
      if (!f) continue;
      const df = state.df.get(term) || 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      const denom = f + K1 * (1 - B + (B * entry.len) / avgdl);
      score += qn * ((idf * (f * (K1 + 1))) / denom);
    }
    if (score > minScore) {
      scored.push({
        chunkId: entry.id,
        docId: entry.docId,
        collectionId: entry.collectionId,
        title: entry.title,
        text: entry.text,
        index: entry.index,
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, Math.max(1, Number(topK) || 5));
  const maxScore = top[0]?.score || 1;
  return top.map((item) => ({
    ...item,
    score: Number(item.score.toFixed(4)),
    normScore: Number((item.score / maxScore).toFixed(4)),
  }));
}

export function getIndexStats() {
  ensureIndex();
  return { chunks: state.entries.size, terms: state.df.size, builtAt: state.builtAt };
}

export function getChunkById(id) {
  ensureIndex();
  return state.entries.get(id) || null;
}
