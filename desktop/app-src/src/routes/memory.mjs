/**
 * routes/memory.mjs — 长期记忆路由（契约 §4 T1 / §5.8）。
 */
import {
  listMemories,
  createMemory,
  updateMemory,
  deleteMemory,
  getMemory,
  searchMemories,
  memoryStats,
} from '../memory/index.mjs';

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export default function register(api) {
  api.get('/api/memory', async (ctx) => {
    return listMemories({
      scope: ctx.query.get('scope') || undefined,
      q: ctx.query.get('q') || undefined,
      status: ctx.query.get('status') || undefined,
      sessionId: ctx.query.get('sessionId') || undefined,
      limit: Math.min(500, Math.max(1, Number(ctx.query.get('limit')) || 200)),
    });
  });

  api.post('/api/memory', async (ctx) => {
    const body = ctx.body || {};
    const { memory, deduped } = createMemory({
      scope: body.scope,
      content: body.content,
      kind: body.kind,
      importance: body.importance,
      sessionId: body.sessionId,
      source: 'manual',
    });
    return { ...memory, deduped };
  });

  api.post('/api/memory/search', async (ctx) => {
    const body = ctx.body || {};
    const query = String(body.query || '').trim();
    if (!query) throw badRequest('检索查询不能为空');
    const results = searchMemories({
      query,
      scope: body.scope ? String(body.scope) : null,
      limit: Math.min(50, Math.max(1, Number(body.limit) || 10)),
    });
    return { results, total: results.length };
  });

  api.get('/api/memory/stats', async () => memoryStats());

  api.patch('/api/memory/:id', async (ctx) => {
    const existing = getMemory(ctx.params.id);
    if (!existing) throw badRequest('记忆不存在', 404);
    const updated = updateMemory(ctx.params.id, ctx.body || {});
    return updated;
  });

  api.delete('/api/memory/:id', async (ctx) => {
    const existing = getMemory(ctx.params.id);
    if (!existing) throw badRequest('记忆不存在', 404);
    deleteMemory(ctx.params.id);
    return { ok: true };
  });
}
