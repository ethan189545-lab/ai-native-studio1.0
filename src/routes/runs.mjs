/**
 * routes/runs.mjs — 运行查询 + SSE 事件回放 + 取消（契约 §4 T1 / §5）。
 */
import { db, COLLECTIONS } from '../db.mjs';
import { getRunChannel } from '../hub.mjs';
import { requestCancel } from '../agent/run-state.mjs';
import { listTracesByRun } from '../agent/trace.mjs';

function notFound(message = '运行不存在') {
  return Object.assign(new Error(message), { status: 404 });
}

function publicRun(run) {
  if (!run) return null;
  return { ...run };
}

export default function register(api) {
  api.get('/api/runs', async (ctx) => {
    const sessionId = ctx.query.get('sessionId');
    const mode = ctx.query.get('mode');
    const limit = Math.min(200, Math.max(1, Number(ctx.query.get('limit')) || 50));
    let docs = db.collection(COLLECTIONS.runs).all();
    if (sessionId) docs = docs.filter((r) => r.sessionId === sessionId);
    if (mode) docs = docs.filter((r) => r.mode === mode);
    docs.sort((a, b) => String(b.startedAt || b.createdAt).localeCompare(String(a.startedAt || a.createdAt)));
    return docs.slice(0, limit).map(publicRun);
  });

  api.get('/api/runs/:id', async (ctx) => {
    const run = db.collection(COLLECTIONS.runs).get(ctx.params.id);
    if (!run) throw notFound();
    const messages = db
      .collection(COLLECTIONS.messages)
      .find((m) => m.runId === ctx.params.id)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    let traces = [];
    try {
      traces = listTracesByRun(ctx.params.id);
    } catch {
      traces = [];
    }
    return {
      run: publicRun(run),
      messages,
      trace: traces,
      traces,
      team: run.team || null,
    };
  });

  /** SSE：回放 + 实时（客户端按 seq 去重） */
  api.get('/api/runs/:id/events', async (ctx) => {
    const run = db.collection(COLLECTIONS.runs).get(ctx.params.id);
    if (!run) throw notFound();
    const sse = ctx.sse();
    const channel = getRunChannel(ctx.params.id);

    if (!channel) {
      // 服务重启后内存通道丢失：发送快照，让前端能收尾
      if (run.status === 'running') {
        sse.send('run.error', {
          data: {
            message: '运行通道已失效（服务可能重启），请重新发起任务',
            code: 'CHANNEL_LOST',
          },
        });
        sse.send('run.done', {
          data: {
            status: 'failed',
            durationMs: run.durationMs || 0,
            usage: run.usage || null,
            messageId: run.messageId || null,
          },
        });
      } else {
        sse.send('run.done', {
          data: {
            status: run.status === 'done' ? 'done' : run.status === 'cancelled' ? 'cancelled' : 'failed',
            durationMs: run.durationMs || 0,
            usage: run.usage || null,
            messageId: run.messageId || null,
            error: run.status === 'failed' ? run.error || undefined : undefined,
          },
        });
      }
      return;
    }

    let unsubscribe = null;
    // 与 public/js/core.js attachRun 的信封约定一致：{ seq, ts, data: <payload> }
    const write = (event) => {
      sse.send(event.type, { seq: event.seq, ts: event.ts, data: event.data });
    };
    try {
      unsubscribe = channel.subscribe(write);
    } catch (err) {
      console.warn(`[runs] SSE 回放失败: ${err.message}`);
    }
    ctx.req.on('close', () => {
      try {
        unsubscribe?.();
      } catch {
        /* ignore */
      }
    });
    return;
  });

  api.post('/api/runs/:id/cancel', async (ctx) => {
    const run = db.collection(COLLECTIONS.runs).get(ctx.params.id);
    if (!run) throw notFound();
    if (run.status !== 'running') {
      return { ok: false, status: run.status, error: '运行已结束，无法取消' };
    }
    const ok = requestCancel(ctx.params.id);
    if (!ok) {
      // 运行控制对象丢失（服务重启等）：直接标记取消并收尾事件
      const now = new Date().toISOString();
      db.collection(COLLECTIONS.runs).update(ctx.params.id, {
        status: 'cancelled',
        endedAt: now,
        durationMs: Date.now() - new Date(run.startedAt || now).getTime(),
      });
      const channel = getRunChannel(ctx.params.id);
      if (channel) {
        channel.emit('run.error', { message: '运行控制已失效，已标记为取消', code: 'CANCEL_FALLBACK' });
        channel.emit('run.done', {
          status: 'cancelled',
          durationMs: run.durationMs || 0,
          usage: run.usage || null,
          messageId: null,
        });
      }
      return { ok: true, note: '运行控制已失效，已标记为取消' };
    }
    return { ok: true };
  });
}
