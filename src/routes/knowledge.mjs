/**
 * routes/knowledge.mjs — 知识库路由（契约 §4 T1 / §5.7）。
 *
 * 集合 CRUD、文档 CRUD、BM25 检索（带 score）。所有写操作同步更新内存索引。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import {
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  deleteKnowledgeCollection,
  searchKnowledge,
  getRagStats,
} from '../rag/index.mjs';

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

const DEFAULT_COLORS = ['#4D7CFE', '#10A37F', '#D97757', '#B7A9FF', '#4285F4', '#F5A524'];

function mapCollection(doc) {
  const docCount = db.collection(COLLECTIONS.documents).count((d) => d.collectionId === doc.id);
  return {
    id: doc.id,
    name: doc.name,
    description: doc.description || '',
    color: doc.color || '#4D7CFE',
    docCount,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
  };
}

export default function register(api) {
  /* ---------------------------- 集合 ---------------------------- */

  api.get('/api/knowledge/collections', async () => {
    const docs = db
      .collection(COLLECTIONS.collections)
      .all()
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return docs.map(mapCollection);
  });

  api.post('/api/knowledge/collections', async (ctx) => {
    const body = ctx.body || {};
    const name = String(body.name || '').trim();
    if (!name) throw badRequest('集合名称不能为空');
    if (name.length > 60) throw badRequest('集合名称过长（最多 60 字）');
    const existing = db
      .collection(COLLECTIONS.collections)
      .find((c) => String(c.name).trim().toLowerCase() === name.toLowerCase());
    if (existing.length) throw badRequest('同名知识库集合已存在', 409);
    const created = db.collection(COLLECTIONS.collections).insert({
      id: newId('kbc'),
      name,
      description: String(body.description || '').slice(0, 300),
      color: String(body.color || '') || DEFAULT_COLORS[db.collection(COLLECTIONS.collections).count() % DEFAULT_COLORS.length],
      docCount: 0,
    });
    return mapCollection(created);
  });

  api.patch('/api/knowledge/collections/:id', async (ctx) => {
    const collection = db.collection(COLLECTIONS.collections).get(ctx.params.id);
    if (!collection) throw badRequest('知识库集合不存在', 404);
    const body = ctx.body || {};
    const patch = {};
    if (body.name !== undefined) {
      const name = String(body.name || '').trim();
      if (!name) throw badRequest('集合名称不能为空');
      patch.name = name.slice(0, 60);
    }
    if (body.description !== undefined) patch.description = String(body.description || '').slice(0, 300);
    if (body.color !== undefined) patch.color = String(body.color || '').slice(0, 32);
    const updated = db.collection(COLLECTIONS.collections).update(ctx.params.id, patch);
    return mapCollection(updated);
  });

  api.delete('/api/knowledge/collections/:id', async (ctx) => {
    return deleteKnowledgeCollection(ctx.params.id);
  });

  /* ---------------------------- 文档 ---------------------------- */

  api.get('/api/knowledge/documents', async (ctx) => {
    const collectionId = ctx.query.get('collectionId');
    let docs = db.collection(COLLECTIONS.documents).all();
    if (collectionId) docs = docs.filter((d) => d.collectionId === collectionId);
    docs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return docs;
  });

  api.post('/api/knowledge/documents', async (ctx) => {
    const body = ctx.body || {};
    const collectionId = String(body.collectionId || '').trim();
    if (!collectionId) throw badRequest('缺少 collectionId');
    const { document, chunks } = createKnowledgeDocument({
      collectionId,
      title: body.title,
      text: body.text,
      source: body.source ? String(body.source).slice(0, 300) : 'manual',
      type: ['text', 'file', 'url'].includes(body.type) ? body.type : 'text',
    });
    return { ...document, chunks: chunks.length };
  });

  api.delete('/api/knowledge/documents/:id', async (ctx) => {
    return deleteKnowledgeDocument(ctx.params.id);
  });

  /* ---------------------------- 检索 ---------------------------- */

  api.post('/api/knowledge/search', async (ctx) => {
    const body = ctx.body || {};
    const query = String(body.query || '').trim();
    if (!query) throw badRequest('检索查询不能为空');
    const topK = Math.min(20, Math.max(1, Number(body.topK) || 5));
    const collectionIds = Array.isArray(body.collectionIds)
      ? body.collectionIds.map(String).filter(Boolean)
      : null;
    const { results, tookMs } = searchKnowledge({ query, collectionIds, topK });
    return {
      results: results.map((item) => ({
        chunkId: item.chunkId,
        docId: item.docId,
        collectionId: item.collectionId,
        title: item.title,
        text: item.text,
        score: item.score,
      })),
      tookMs,
      total: results.length,
      stats: getRagStats(),
    };
  });
}
