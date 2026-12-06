/**
 * routes/prompts.mjs — 提示词版本管理 + 负反馈驱动的优化草案（T2 平台层）。
 *
 * GET  /api/prompts                 列表（不含全文，含版本元信息）
 * GET  /api/prompts/:key            单个提示词全量（versions 含全文）
 * POST /api/prompts/:key/versions   {content,note?,activate?} -> {prompt,version,active}
 * POST /api/prompts/:key/activate   {version} -> prompt
 * POST /api/prompts/:key/optimize   {feedbackIds?} -> {draft:{content,changes,rationale},version}
 */
import {
  listPrompts,
  getPrompt,
  bumpPromptVersion,
  activatePromptVersion,
} from '../prompts.mjs';
import { appendAudit } from '../audit.mjs';
import { httpError } from '../platform/errors.mjs';
import { optimizePrompt } from '../platform/prompt-optimizer.mjs';

/** 列表项：不含全文，避免一次拉 13 个提示词的完整内容 */
function toSummary(doc) {
  return {
    id: doc.id,
    key: doc.key,
    name: doc.name,
    description: doc.description,
    activeVersion: doc.activeVersion,
    versionCount: (doc.versions || []).length,
    versions: (doc.versions || []).map((v) => ({
      version: v.version,
      note: v.note,
      source: v.source,
      createdAt: v.createdAt,
      length: typeof v.content === 'string' ? v.content.length : 0,
    })),
    updatedAt: doc.updatedAt,
  };
}

/** 全量：保留 versions 的完整 content，并补一个 activeContent 方便前端直接展示 */
function toFull(doc) {
  const active = (doc.versions || []).find((v) => v.version === doc.activeVersion) || doc.versions?.[doc.versions.length - 1];
  return {
    ...doc,
    activeContent: active?.content || '',
  };
}

export default function register(api) {
  api.get('/api/prompts', async () =>
    listPrompts()
      .map(toSummary)
      .sort((a, b) => String(a.key).localeCompare(String(b.key))),
  );

  api.get('/api/prompts/:key', async (ctx) => {
    const doc = getPrompt(ctx.params.key);
    if (!doc) throw httpError(404, `未知提示词：${ctx.params.key}`);
    return toFull(doc);
  });

  api.post('/api/prompts/:key/versions', async (ctx) => {
    const body = ctx.body || {};
    const key = ctx.params.key;
    if (typeof body.content !== 'string' || !body.content.trim()) {
      throw httpError(400, '提示词内容不能为空（content）');
    }
    if (body.content.length > 60000) throw httpError(400, '提示词内容过长（≤60000 字符）');
    const activate = body.activate === true; // 默认不激活：新建版本后需显式激活，避免误改线上行为
    const note = typeof body.note === 'string' ? body.note.slice(0, 500) : '';
    const result = bumpPromptVersion(key, {
      content: body.content,
      note,
      source: 'user',
      activate,
    });
    appendAudit({
      actor: 'platform',
      action: 'prompt.version.create',
      target: key,
      detail: `新建提示词版本 v${result.version}（${activate ? '已激活' : '未激活'}）${note ? `：${note}` : ''}`,
      risk: 'low',
    });
    return {
      prompt: toFull(result.prompt),
      version: result.version,
      active: result.active,
    };
  });

  api.post('/api/prompts/:key/activate', async (ctx) => {
    const body = ctx.body || {};
    const key = ctx.params.key;
    const version = Number(body.version);
    if (!Number.isInteger(version) || version <= 0) throw httpError(400, 'version 必须是正整数');
    const prompt = activatePromptVersion(key, version);
    appendAudit({
      actor: 'platform',
      action: 'prompt.activate',
      target: key,
      detail: `激活提示词版本 v${version}`,
      risk: 'low',
    });
    return toFull(prompt);
  });

  api.post('/api/prompts/:key/optimize', async (ctx) => {
    const body = ctx.body || {};
    const feedbackIds = Array.isArray(body.feedbackIds) ? body.feedbackIds : undefined;
    return optimizePrompt(ctx.params.key, { feedbackIds });
  });
}
