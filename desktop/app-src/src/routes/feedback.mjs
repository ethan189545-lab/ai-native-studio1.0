/**
 * routes/feedback.mjs — 用户反馈（赞/踩/纠正）与负反馈箱（T2 平台层）。
 *
 * POST /api/feedback   {runId,messageId?,rating,reason?,correction?,tags?} -> feedback
 * GET  /api/feedback?limit=&rating=
 * GET  /api/feedback/stats -> {up,down,correction,total}
 *
 * 注意：若带 messageId，会同步更新对应 message 的 feedback 字段（T3 消息气泡回显用）。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { appendAudit } from '../audit.mjs';
import { httpError } from '../platform/errors.mjs';

const RATINGS = new Set(['up', 'down', 'correction']);
const str = (v) => (typeof v === 'string' ? v : '');

function parseLimit(raw, def = 100, max = 500) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

export default function register(api) {
  api.post('/api/feedback', async (ctx) => {
    const body = ctx.body || {};
    const runId = str(body.runId).trim();
    const rating = str(body.rating).trim();
    if (!runId) throw httpError(400, '缺少 runId：反馈必须关联一次运行');
    if (!RATINGS.has(rating)) throw httpError(400, `rating 无效：${rating || '(空)'}（可选 up / down / correction）`);
    const reason = str(body.reason).slice(0, 2000);
    const correction = str(body.correction).slice(0, 4000);
    if (rating === 'correction' && !correction.trim() && !reason.trim()) {
      throw httpError(400, '纠正反馈需要填写 correction 或 reason');
    }
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()).slice(0, 10)
      : [];
    const feedback = db.collection(COLLECTIONS.feedback).insert({
      id: newId('fb'),
      runId,
      messageId: body.messageId ? String(body.messageId) : null,
      rating,
      reason,
      correction,
      tags,
      createdAt: new Date().toISOString(),
    });

    // 同步到消息气泡（若消息存在）：仅写 feedback 字段，不改动 T1 的其他数据
    if (feedback.messageId) {
      const messageCol = db.collection(COLLECTIONS.messages);
      const message = messageCol.get(feedback.messageId);
      if (message) {
        messageCol.update(feedback.messageId, {
          feedback: { rating, reason, correction, feedbackId: feedback.id, createdAt: feedback.createdAt },
        });
      }
    }

    appendAudit({
      actor: 'user',
      action: 'feedback.create',
      target: runId,
      detail: `反馈 ${rating}${reason ? `：${reason.slice(0, 200)}` : ''}`,
      risk: 'low',
      runId,
      meta: { feedbackId: feedback.id, messageId: feedback.messageId },
    });
    return feedback;
  });

  api.get('/api/feedback', async (ctx) => {
    const rating = ctx.query.get('rating');
    const runId = ctx.query.get('runId');
    const limit = parseLimit(ctx.query.get('limit'), 100, 500);
    let items = db.collection(COLLECTIONS.feedback).all();
    if (rating) items = items.filter((f) => f.rating === rating);
    if (runId) items = items.filter((f) => f.runId === runId);
    return items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, limit);
  });

  api.get('/api/feedback/stats', async () => {
    const all = db.collection(COLLECTIONS.feedback).all();
    const up = all.filter((f) => f.rating === 'up').length;
    const down = all.filter((f) => f.rating === 'down').length;
    const correction = all.filter((f) => f.rating === 'correction').length;
    return {
      up,
      down,
      correction,
      total: all.length,
      negative: down + correction,
      recent: all
        .filter((f) => f.rating === 'down' || f.rating === 'correction')
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 5)
        .map((f) => ({ id: f.id, runId: f.runId, rating: f.rating, reason: f.reason, createdAt: f.createdAt })),
    };
  });
}
