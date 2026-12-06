/**
 * index.mjs — RAG 领域入口：知识库文档生命周期 + BM25 检索 + LLM 查询扩展/重排 + 引用。
 *
 * 契约 §5.7：切块 ~600~900 字、重叠 80 字、保留标题；BM25 索引常驻内存（启动重建、增删更新）；
 * 检索前用 query.expander 生成关键词（失败回退原 query）；返回 topK=5 带 score。
 */
import { config } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { recordTrace } from '../agent/trace.mjs';
import { parseJsonLoose, truncate, uniqueBy } from '../agent/util.mjs';
import { chunkText } from './chunker.mjs';
import {
  rebuildIndex,
  indexChunks,
  removeByDoc,
  removeByCollection,
  getIndexStats,
  search as bm25Search,
} from './bm25.mjs';

/* ------------------------------------------------------------------ */
/* 文档生命周期                                                        */
/* ------------------------------------------------------------------ */

export function splitDocument(title, text) {
  return chunkText(title, text);
}

function refreshCollectionDocCount(collectionId) {
  try {
    const docs = db.collection(COLLECTIONS.documents).find((d) => d.collectionId === collectionId);
    db.collection(COLLECTIONS.collections).update(collectionId, { docCount: docs.length });
    return docs.length;
  } catch {
    return 0;
  }
}

/**
 * 创建文档：切块 -> 持久化 kb_documents/kb_chunks -> 增量更新 BM25 索引 -> 更新 docCount。
 */
export function createKnowledgeDocument({ collectionId, title, text, source = 'manual', type = 'text' } = {}) {
  const collection = db.collection(COLLECTIONS.collections).get(collectionId);
  if (!collection) throw Object.assign(new Error('知识库集合不存在'), { status: 404 });
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw Object.assign(new Error('文档标题不能为空'), { status: 400 });
  const content = String(text || '');
  if (!content.trim()) throw Object.assign(new Error('文档内容不能为空'), { status: 400 });
  const pieces = splitDocument(cleanTitle, content);
  if (!pieces.length) throw Object.assign(new Error('文档内容解析后为空'), { status: 400 });

  const docId = newId('doc');
  db.collection(COLLECTIONS.documents).insert({
    id: docId,
    collectionId,
    title: cleanTitle,
    source: source || 'manual',
    type: ['text', 'file', 'url'].includes(type) ? type : 'text',
    size: Buffer.byteLength(content, 'utf8'),
    chunkCount: pieces.length,
  });
  const chunks = pieces.map((piece) =>
    db.collection(COLLECTIONS.chunks).insert({
      id: newId('chk'),
      docId,
      collectionId,
      index: piece.index,
      title: piece.title,
      text: piece.text,
    })
  );
  indexChunks(chunks);
  refreshCollectionDocCount(collectionId);
  return {
    document: db.collection(COLLECTIONS.documents).get(docId),
    chunks,
  };
}

export function deleteKnowledgeDocument(docId) {
  const doc = db.collection(COLLECTIONS.documents).get(docId);
  if (!doc) throw Object.assign(new Error('文档不存在'), { status: 404 });
  const removedChunks = db.collection(COLLECTIONS.chunks).removeWhere((c) => c.docId === docId);
  removeByDoc(docId);
  db.collection(COLLECTIONS.documents).remove(docId);
  refreshCollectionDocCount(doc.collectionId);
  return { ok: true, removedChunks };
}

export function deleteKnowledgeCollection(collectionId) {
  const collection = db.collection(COLLECTIONS.collections).get(collectionId);
  if (!collection) throw Object.assign(new Error('知识库集合不存在'), { status: 404 });
  const docIds = db.collection(COLLECTIONS.documents).find((d) => d.collectionId === collectionId).map((d) => d.id);
  db.collection(COLLECTIONS.chunks).removeWhere((c) => c.collectionId === collectionId);
  db.collection(COLLECTIONS.documents).removeWhere((d) => d.collectionId === collectionId);
  removeByCollection(collectionId);
  db.collection(COLLECTIONS.collections).remove(collectionId);
  return { ok: true, removedDocuments: docIds.length };
}

/** 从持久化数据重建内存索引（启动时惰性调用，也供接口手动触发） */
export function rebuildKnowledgeIndex() {
  return rebuildIndex();
}

export function getRagStats() {
  const stats = getIndexStats();
  return {
    ...stats,
    documents: db.collection(COLLECTIONS.documents).count(),
    collections: db.collection(COLLECTIONS.collections).count(),
  };
}

/* ------------------------------------------------------------------ */
/* 检索                                                                */
/* ------------------------------------------------------------------ */

/** 纯 BM25 检索（工具调用 / 检索测试接口使用，快速、确定性） */
export function searchKnowledge({ query, collectionIds = null, topK = 5 } = {}) {
  const startedAt = Date.now();
  const results = bm25Search(String(query || ''), { collectionIds, topK });
  return { results, tookMs: Date.now() - startedAt };
}

async function expandQuery({ query, profile, runId, signal }) {
  const prompt = getActiveContent('query.expander');
  if (!prompt) return null;
  const { result } = await runRoleChat({
    role: 'reranker',
    profile,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: `用户问题：${query}` },
    ],
    purpose: 'rerank',
    runId,
    signal,
    temperature: 0.2,
    maxTokens: 400,
    timeoutMs: 20000,
  });
  const parsed = parseJsonLoose(result.content);
  if (!parsed) return null;
  const keywords = (Array.isArray(parsed.keywords) ? parsed.keywords : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  const englishKeywords = (Array.isArray(parsed.englishKeywords) ? parsed.englishKeywords : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  return {
    rewritten: String(parsed.rewritten || '').slice(0, 500),
    keywords,
    englishKeywords,
  };
}

async function rerankCandidates({ query, candidates, topK, profile, runId, signal }) {
  const prompt = getActiveContent('reranker');
  if (!prompt) return null;
  const list = candidates.slice(0, Math.max(topK * 2, 8)).map((c) => ({
    id: c.chunkId,
    title: c.title,
    text: truncate(c.text, 280),
  }));
  const { result } = await runRoleChat({
    role: 'reranker',
    profile,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: JSON.stringify({ question: query, candidates: list }) },
    ],
    purpose: 'rerank',
    runId,
    signal,
    temperature: 0,
    maxTokens: 800,
    timeoutMs: 25000,
  });
  const parsed = parseJsonLoose(result.content);
  const ranking = Array.isArray(parsed?.ranking) ? parsed.ranking : [];
  if (!ranking.length) return null;
  const scoreById = new Map(ranking.map((r) => [String(r.id), Number(r.score) || 0]));
  const merged = candidates
    .map((c) => ({ ...c, rerankScore: scoreById.has(c.chunkId) ? scoreById.get(c.chunkId) : null }))
    .filter((c) => c.rerankScore !== null);
  if (!merged.length) return null;
  for (const item of merged) {
    item.score = Number((0.5 * (item.normScore || 0) + 0.5 * item.rerankScore).toFixed(4));
  }
  merged.sort((a, b) => b.score - a.score);
  return merged.slice(0, topK);
}

/**
 * 智能检索：查询扩展 -> BM25 -> LLM 重排（可选）-> topK。
 * 任何 LLM 步骤失败都回退到纯 BM25，不影响主流程。
 */
export async function searchKnowledgeSmart({
  query,
  collectionIds = null,
  topK = 5,
  profile = config.defaultProfile,
  runId = null,
  signal = null,
  useExpansion = true,
  useRerank = true,
} = {}) {
  const startedAt = Date.now();
  const stats = getIndexStats();
  if (!stats.chunks) {
    return { results: [], tookMs: Date.now() - startedAt, expansion: null, candidateCount: 0 };
  }

  let expansion = null;
  if (useExpansion && !signal?.aborted) {
    expansion = await expandQuery({ query, profile, runId, signal }).catch((err) => {
      console.warn(`[rag] 查询扩展失败，使用原始查询: ${err.message}`);
      return null;
    });
  }
  if (signal?.aborted) {
    throw Object.assign(new Error('运行已取消'), { code: 'CANCELLED' });
  }

  const combinedQuery = [
    query,
    expansion?.rewritten,
    ...(expansion?.keywords || []),
    ...(expansion?.englishKeywords || []),
  ]
    .filter(Boolean)
    .join(' ');
  const candidates = bm25Search(combinedQuery, {
    collectionIds,
    topK: Math.max(topK * 4, 12),
  });

  let results = candidates;
  if (useRerank && candidates.length > topK && !signal?.aborted) {
    const reranked = await rerankCandidates({ query, candidates, topK, profile, runId, signal }).catch((err) => {
      console.warn(`[rag] 检索重排失败，使用 BM25 顺序: ${err.message}`);
      return null;
    });
    if (reranked && reranked.length) results = reranked;
  }

  const finalResults = results.slice(0, Math.max(1, Number(topK) || 5));
  const tookMs = Date.now() - startedAt;
  try {
    const startIso = new Date(startedAt).toISOString();
    recordTrace({
      runId: runId || null,
      kind: 'retrieval',
      name: 'knowledge_search',
      status: 'ok',
      startedAt: startIso,
      endedAt: new Date().toISOString(),
      durationMs: tookMs,
      meta: {
        query: String(query || '').slice(0, 300),
        collectionIds: collectionIds || null,
        candidateCount: candidates.length,
        hitCount: finalResults.length,
        expandedKeywords: expansion?.keywords || null,
        reranked: results !== candidates,
      },
    });
  } catch {
    /* trace 失败不影响检索 */
  }
  return { results: finalResults, tookMs, expansion, candidateCount: candidates.length };
}

/** 检索结果 -> citations 事件/message.citations 数据（契约字段） */
export function toCitations(results = []) {
  return results.map((item) => ({
    id: item.chunkId,
    docId: item.docId,
    collectionId: item.collectionId,
    title: item.title,
    text: truncate(item.text || '', 1200),
    score: item.score,
  }));
}

/** 合并多来源 citations（去重，保持插入顺序） */
export function mergeCitations(...lists) {
  return uniqueBy(
    lists.flat().filter(Boolean),
    (item) => item.id || `${item.collectionId}:${item.title}:${String(item.text || '').slice(0, 40)}`
  );
}

/** 意图启发式：即使规划器没要求，也判断是否值得检索知识库 */
export function shouldRetrieve(input) {
  const text = String(input || '');
  if (!text.trim()) return false;
  if (/(知识库|文档|资料|手册|规范|制度|报告|检索|查找|引用|依据|根据.{0,6}(材料|文档|资料|知识)|总结|对比|分析|方案)/.test(text)) {
    return true;
  }
  // 较长的信息型问题（>18 字且含疑问特征）也倾向检索
  if (text.length > 18 && /(是什么|为什么|如何|怎么|哪些|多少|区别|原理|流程|步骤)/.test(text)) return true;
  return false;
}
