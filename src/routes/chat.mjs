/**
 * routes/chat.mjs — 对话与会话路由（契约 §4 T1）。
 *
 * POST /api/chat 立即返回 {runId, sessionId}；Agent 执行异步进行，事件走 SSE。
 * 同时注册 /api/sessions 会话管理接口（server.mjs 不单独加载 sessions 路由模块）。
 */
import { config, listProfiles } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { createRunChannel } from '../hub.mjs';
import { getSettings } from '../settings.mjs';
import { createRunControl } from '../agent/run-state.mjs';
import { executeRun } from '../agent/loop.mjs';

const nowIso = () => new Date().toISOString();

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function deriveTitle(message) {
  const text = String(message || '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 30) : '新会话';
}

function getSessionOrThrow(sessionId) {
  const session = db.collection(COLLECTIONS.sessions).get(sessionId);
  if (!session) throw badRequest('会话不存在', 404);
  return session;
}

function profileOrDefault(profile) {
  const settings = getSettings();
  const wanted = String(profile || settings.routingProfile || config.defaultProfile);
  const profiles = listProfiles();
  if (!profiles.some((item) => item.id === wanted)) {
    throw badRequest(`未知路由档位：${wanted}`);
  }
  return wanted;
}

function mapSession(session) {
  if (!session) return null;
  return {
    ...session,
    messageCount: session.messageCount || 0,
    pinned: Boolean(session.pinned),
    archived: Boolean(session.archived),
  };
}

export default function register(api) {
  /* ------------------------------------------------------------------ */
  /* 对话                                                                */
  /* ------------------------------------------------------------------ */

  api.post('/api/chat', async (ctx) => {
    const body = ctx.body || {};
    const message = String(body.message ?? '').trim();
    if (!message) throw badRequest('消息内容不能为空');
    if (message.length > 20000) throw badRequest('消息内容过长（最多 20000 字）');

    const mode = body.mode === 'team' ? 'team' : 'single';
    const settings = getSettings();
    const profile = profileOrDefault(body.profile);

    let session;
    if (body.sessionId) {
      session = getSessionOrThrow(String(body.sessionId));
    } else {
      const created = db.collection(COLLECTIONS.sessions).insert({
        id: newId('ses'),
        title: deriveTitle(message),
        titleWasAuto: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        messageCount: 0,
        lastRunId: null,
        pinned: false,
        archived: false,
      });
      session = created;
    }

    const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
      .map(String)
      .filter((id) => Boolean(db.collection(COLLECTIONS.uploads).get(id)));

    let modelOverride = null;
    if (body.modelOverride && body.modelOverride.providerId && body.modelOverride.modelId) {
      modelOverride = {
        providerId: String(body.modelOverride.providerId),
        modelId: String(body.modelOverride.modelId),
      };
    }

    const runId = newId('run');
    const now = nowIso();
    db.collection(COLLECTIONS.messages).insert({
      id: newId('msg'),
      sessionId: session.id,
      runId,
      role: 'user',
      content: message,
      attachments: attachments.length ? attachments : undefined,
      createdAt: now,
    });
    db.collection(COLLECTIONS.runs).insert({
      id: runId,
      sessionId: session.id,
      parentRunId: null,
      depth: 0,
      mode,
      profile,
      input: message,
      attachments: attachments.length ? attachments : undefined,
      modelOverride: modelOverride || undefined,
      status: 'running',
      plan: null,
      team: null,
      route: null,
      citations: [],
      statusHistory: [{ status: 'running', at: now }],
      usage: null,
      messageId: null,
      error: null,
      startedAt: now,
      endedAt: null,
      durationMs: 0,
    });
    db.collection(COLLECTIONS.sessions).update(session.id, {
      lastRunId: runId,
      updatedAt: now,
      messageCount: db.collection(COLLECTIONS.messages).count((m) => m.sessionId === session.id),
    });

    const channel = createRunChannel(runId);
    const control = createRunControl(runId, { channel, maxRunMs: config.maxRunMs });

    // 异步执行，不阻塞 HTTP 响应
    executeRun({
      runId,
      sessionId: session.id,
      mode,
      profile,
      input: message,
      attachments,
      control,
      channel,
      modelOverride,
    }).catch((err) => {
      console.error(`[chat] run ${runId} 未捕获异常:`, err);
      try {
        channel.emit('run.error', { message: '运行引擎异常，请重试', code: 'ENGINE_ERROR' });
        channel.emit('run.done', { status: 'failed', durationMs: 0, usage: null, messageId: null });
        db.collection(COLLECTIONS.runs).update(runId, {
          status: 'failed',
          error: String(err?.message || err).slice(0, 500),
          endedAt: nowIso(),
          durationMs: 0,
        });
      } catch {
        /* ignore */
      }
    });

    return { runId, sessionId: session.id };
  });

  /* ------------------------------------------------------------------ */
  /* 会话管理                                                            */
  /* ------------------------------------------------------------------ */

  api.get('/api/sessions', async (ctx) => {
    const limit = Math.min(200, Math.max(1, Number(ctx.query.get('limit')) || 50));
    const docs = db
      .collection(COLLECTIONS.sessions)
      .all()
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    return docs.slice(0, limit).map(mapSession);
  });

  api.post('/api/sessions', async (ctx) => {
    const body = ctx.body || {};
    const title = String(body.title || '').trim();
    const now = nowIso();
    const session = db.collection(COLLECTIONS.sessions).insert({
      id: newId('ses'),
      title: title || '新会话',
      titleWasAuto: !title,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      lastRunId: null,
      pinned: false,
      archived: false,
    });
    return mapSession(session);
  });

  api.get('/api/sessions/:id', async (ctx) => {
    const session = db.collection(COLLECTIONS.sessions).get(ctx.params.id);
    if (!session) throw badRequest('会话不存在', 404);
    const messages = db
      .collection(COLLECTIONS.messages)
      .find((m) => m.sessionId === ctx.params.id)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return { session: mapSession(session), messages };
  });

  api.patch('/api/sessions/:id', async (ctx) => {
    const session = db.collection(COLLECTIONS.sessions).get(ctx.params.id);
    if (!session) throw badRequest('会话不存在', 404);
    const body = ctx.body || {};
    const patch = { updatedAt: nowIso() };
    if (body.title !== undefined) {
      const title = String(body.title || '').trim();
      if (!title) throw badRequest('会话标题不能为空');
      patch.title = title.slice(0, 100);
      patch.titleWasAuto = false;
    }
    if (body.pinned !== undefined) patch.pinned = Boolean(body.pinned);
    if (body.archived !== undefined) patch.archived = Boolean(body.archived);
    return mapSession(db.collection(COLLECTIONS.sessions).update(ctx.params.id, patch));
  });

  api.delete('/api/sessions/:id', async (ctx) => {
    const session = db.collection(COLLECTIONS.sessions).get(ctx.params.id);
    if (!session) throw badRequest('会话不存在', 404);
    const removedMessages = db.collection(COLLECTIONS.messages).removeWhere((m) => m.sessionId === ctx.params.id);
    const removedRuns = db.collection(COLLECTIONS.runs).removeWhere((r) => r.sessionId === ctx.params.id);
    db.collection(COLLECTIONS.sessions).remove(ctx.params.id);
    return { ok: true, removedMessages, removedRuns };
  });
}
