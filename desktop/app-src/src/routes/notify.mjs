/**
 * routes/notify.mjs — 通知发送接口（T7，契约 CONTRACT2 §4）。
 *
 * POST /api/notify/test  → {title?, text?} 向所有已配置渠道发一条测试通知
 * GET  /api/notify/status → 通知订阅状态 + 渠道配置情况（脱敏）
 *
 * 说明：未配置渠道时返回 {ok:false, sent:[], errors:[{kind:'all', error:'中文原因'}]}，不抛 5xx。
 */
import { getChannelStatus, getIntegrationSettings, sendNotification } from '../notify/notify.mjs';

export default function register(api) {
  api.post('/api/notify/test', async (ctx) => {
    const title = String(ctx.body?.title || 'AI Native Studio 测试通知');
    const text = String(
      ctx.body?.text || '这是一条来自公司运转台「消息集成」的测试消息，收到即表示通知渠道可用。'
    );
    const result = await sendNotification({ title, text, kind: 'info' });
    return {
      ok: result.sent.length > 0 && result.errors.length === 0,
      sent: result.sent,
      errors: result.errors,
      at: new Date().toISOString(),
    };
  });

  api.get('/api/notify/status', async () => {
    const settings = getIntegrationSettings();
    return {
      enabled: settings.enabled,
      notifyOn: settings.notifyOn,
      channels: getChannelStatus(),
      updatedAt: settings.updatedAt,
    };
  });
}
