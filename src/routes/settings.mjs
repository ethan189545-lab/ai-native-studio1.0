/**
 * routes/settings.mjs — 应用设置（T2 平台层；T1 每次 run 读取 settings.routingProfile）。
 *
 * GET   /api/settings  -> settings
 * PATCH /api/settings  -> 合并写回后的新 settings
 *
 * 允许写入的字段见 CONTRACT §2 settings.mjs 的 DEFAULT_SETTINGS；未知字段忽略（兼容前端回传整个对象）。
 */
import { getSettings, updateSettings } from '../settings.mjs';
import { listProfiles } from '../config.mjs';
import { appendAudit } from '../audit.mjs';
import { httpError } from '../platform/errors.mjs';

const APPROVAL_MODES = new Set(['risk', 'always', 'never']);
const MODES = new Set(['single', 'team']);
const GUARDRAIL_KEYS = new Set(['injectionScan', 'redaction', 'piiMask', 'citationRequired']);

const isBool = (v) => typeof v === 'boolean';

/** 校验并构造 patch；未知字段直接忽略，非法值返回 400 中文提示 */
export function buildSettingsPatch(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, '请求体必须是 JSON 对象');
  const patch = {};

  if (body.routingProfile !== undefined) {
    const profileIds = new Set(listProfiles().map((p) => p.id));
    const value = String(body.routingProfile);
    if (!profileIds.has(value)) {
      throw httpError(400, `未知路由档位：${value}（可选 ${[...profileIds].join(' / ')}）`);
    }
    patch.routingProfile = value;
  }
  if (body.approvalMode !== undefined) {
    const value = String(body.approvalMode);
    if (!APPROVAL_MODES.has(value)) throw httpError(400, `approvalMode 无效：${value}（可选 risk / always / never）`);
    patch.approvalMode = value;
  }
  if (body.defaultMode !== undefined) {
    const value = String(body.defaultMode);
    if (!MODES.has(value)) throw httpError(400, `defaultMode 无效：${value}（可选 single / team）`);
    patch.defaultMode = value;
  }
  for (const key of ['allowShell', 'allowFileWrite', 'autoMemory', 'showReasoning']) {
    if (body[key] === undefined) continue;
    if (!isBool(body[key])) throw httpError(400, `${key} 必须是布尔值`);
    patch[key] = body[key];
  }
  if (body.toolTimeoutMs !== undefined) {
    const n = Number(body.toolTimeoutMs);
    if (!Number.isFinite(n) || n < 5000 || n > 300000) {
      throw httpError(400, 'toolTimeoutMs 必须是 5000~300000 之间的数字（毫秒）');
    }
    patch.toolTimeoutMs = Math.round(n);
  }
  if (body.retentionDays !== undefined) {
    const n = Number(body.retentionDays);
    if (!Number.isFinite(n) || n < 1 || n > 3650) {
      throw httpError(400, 'retentionDays 必须是 1~3650 之间的数字（天）');
    }
    patch.retentionDays = Math.round(n);
  }
  if (body.guardrails !== undefined) {
    if (!body.guardrails || typeof body.guardrails !== 'object' || Array.isArray(body.guardrails)) {
      throw httpError(400, 'guardrails 必须是对象');
    }
    const guardrails = {};
    for (const key of GUARDRAIL_KEYS) {
      if (body.guardrails[key] === undefined) continue;
      if (!isBool(body.guardrails[key])) throw httpError(400, `guardrails.${key} 必须是布尔值`);
      guardrails[key] = body.guardrails[key];
    }
    if (Object.keys(guardrails).length) patch.guardrails = guardrails;
  }
  return patch;
}

export default function register(api) {
  api.get('/api/settings', async () => getSettings());

  api.patch('/api/settings', async (ctx) => {
    const patch = buildSettingsPatch(ctx.body || {});
    const next = updateSettings(patch);
    const changed = Object.keys(patch);
    appendAudit({
      actor: 'user',
      action: 'settings.update',
      target: 'app',
      detail: changed.length ? `更新设置：${changed.join(', ')}` : '更新设置（无有效字段变化）',
      risk: 'low',
      meta: { changed },
    });
    return next;
  });
}
