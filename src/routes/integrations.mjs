/**
 * routes/integrations.mjs — 消息集成（飞书 / 企业微信 / 通用 webhook）配置与测试（T7，契约 CONTRACT2 §4）。
 *
 * GET   /api/integrations        → 脱敏设置 + 各渠道配置状态 + 联网搜索状态
 * PATCH /api/integrations        → 更新设置（webhook 明文只写本地，不回传）
 * POST  /api/integrations/test   → {kind:'feishu'|'wecom'|'generic'} 测试单渠道
 */
import { badRequest } from '../platform/errors.mjs';
import {
  KINDS,
  getChannelStatus,
  getIntegrationSettings,
  kindLabel,
  testIntegration,
  updateIntegrationSettings,
} from '../notify/notify.mjs';
import { webSearchStatus } from '../search/web-search.mjs';

export default function register(api) {
  api.get('/api/integrations', async () => {
    const settings = getIntegrationSettings();
    const channels = getChannelStatus();
    const webSearch = await webSearchStatus().catch(() => ({
      ok: false,
      providers: ['bing'],
      error: '联网搜索状态探测失败',
    }));
    return {
      ...settings,
      channels,
      webSearch: {
        ok: Boolean(webSearch?.ok),
        providers: Array.isArray(webSearch?.providers) ? webSearch.providers : ['bing'],
        ...(webSearch?.via ? { via: webSearch.via } : {}),
        ...(webSearch?.latencyMs !== undefined ? { latencyMs: webSearch.latencyMs } : {}),
        ...(webSearch?.error ? { error: webSearch.error } : {}),
      },
      configured: KINDS.filter((kind) => channels[kind]?.configured),
    };
  });

  api.patch('/api/integrations', async (ctx) => {
    const patch = ctx.body || {};
    if (typeof patch !== 'object' || Array.isArray(patch)) throw badRequest('请求体必须是 JSON 对象');
    const settings = updateIntegrationSettings(patch);
    return { ...settings, channels: getChannelStatus() };
  });

  api.post('/api/integrations/test', async (ctx) => {
    const kind = String(ctx.body?.kind || '');
    if (!KINDS.includes(kind)) throw badRequest(`kind 必须是 ${KINDS.join(' / ')} 之一`);
    const result = await testIntegration(kind);
    return {
      kind,
      label: kindLabel(kind),
      ...result,
    };
  });
}
