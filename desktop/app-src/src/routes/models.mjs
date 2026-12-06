/**
 * routes/models.mjs — 模型与路由（T2 平台层）。
 *
 * GET  /api/models          供应商目录 + 角色链 + 健康状态（10 分钟内缓存复用）
 * POST /api/models/refresh  真实刷新供应商健康（全部或指定 providerId）
 * POST /api/models/test     单模型真实连通性测试（chat 调用，落 llm_calls 与审计）
 */
import { loadCatalog, listProfiles, listProviders, getProvider } from '../config.mjs';
import { getSettings } from '../settings.mjs';
import { chat } from '../llm/client.mjs';
import { appendAudit } from '../audit.mjs';
import { httpError } from '../platform/errors.mjs';
import {
  refreshHealth,
  getHealthMap,
  warmupHealth,
  getLastRefreshAt,
  describeProviderError,
} from '../platform/provider-health.mjs';
import { recordLlmCall } from '../platform/llm-calls.mjs';

const DEFAULT_TEST_PROMPT = '用一句话介绍你自己（不超过 30 字）。';

/** 组装与契约一致的 provider 列表（health 来自真实探测缓存） */
function buildProviders() {
  const catalog = loadCatalog();
  const healthMap = getHealthMap();
  const listed = new Map(listProviders().map((p) => [p.id, p]));
  return catalog.providers.map((provider) => {
    const meta = listed.get(provider.id) || {};
    const health = healthMap[provider.id] || { status: 'unknown', checkedAt: null };
    return {
      id: provider.id,
      name: provider.name,
      vendor: provider.vendor,
      accent: provider.accent,
      note: provider.note,
      hasKey: Boolean(meta.hasKey),
      keyMasked: meta.keyMasked || '',
      restricted: Boolean(provider.restricted),
      health,
      models: provider.models.map((model) => ({
        id: model.id,
        label: model.label,
        contextWindow: model.contextWindow,
        maxOutput: model.maxOutput,
        supports: model.supports || [],
        price: model.price || { in: 0, out: 0 },
        tier: model.tier,
        speed: model.speed,
      })),
    };
  });
}

export default function register(api) {
  api.get('/api/models', async () => {
    // 首次访问等待预热（最多 3.5s），之后命中 10 分钟缓存
    await warmupHealth({ timeoutMs: 3500 });
    return {
      profiles: listProfiles(),
      defaultProfile: getSettings().routingProfile,
      providers: buildProviders(),
      roles: loadCatalog().roles,
      refreshedAt: getLastRefreshAt(),
      healthTtlMs: 10 * 60 * 1000,
    };
  });

  api.post('/api/models/refresh', async (ctx) => {
    const providerId = ctx.body?.providerId ? String(ctx.body.providerId) : undefined;
    const health = await refreshHealth(providerId);
    const providers = buildProviders();
    return {
      providers,
      refreshedAt: getLastRefreshAt(),
      summary: {
        total: providers.length,
        ok: providers.filter((p) => p.health.status === 'ok').length,
        error: providers.filter((p) => p.health.status === 'error').length,
        unknown: providers.filter((p) => p.health.status === 'unknown').length,
      },
      health,
    };
  });

  api.post('/api/models/test', async (ctx) => {
    const body = ctx.body || {};
    const providerId = body.providerId ? String(body.providerId) : '';
    const modelIdInput = body.modelId ? String(body.modelId) : '';
    if (!providerId) throw httpError(400, '缺少 providerId');
    const provider = getProvider(providerId);
    if (!provider) throw httpError(404, `未知模型供应商：${providerId}`);
    const model = modelIdInput
      ? provider.models.find((m) => m.id === modelIdInput)
      : provider.models.find((m) => (m.supports || []).includes('chat'));
    if (!model) {
      throw httpError(404, modelIdInput ? `模型不存在：${providerId}:${modelIdInput}` : `${provider.name} 下没有可对话模型`);
    }
    if (!(model.supports || []).includes('chat')) {
      throw httpError(400, `模型 ${model.id} 不支持对话测试（能力：${(model.supports || []).join('/') || '无'}）`);
    }
    const promptInput = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const prompt = promptInput ? promptInput.slice(0, 2000) : DEFAULT_TEST_PROMPT;
    const startedAt = Date.now();
    try {
      const result = await chat({
        providerId,
        modelId: model.id,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
        maxTokens: 512,
        timeoutMs: 60000,
      });
      recordLlmCall({ purpose: 'test', providerId, modelId: model.id, status: 'ok', result });
      appendAudit({
        actor: 'platform',
        action: 'models.test',
        target: `${providerId}:${model.id}`,
        detail: `模型连通性测试成功，延迟 ${result.latencyMs}ms`,
        risk: 'low',
      });
      return {
        ok: true,
        providerId,
        modelId: model.id,
        modelLabel: model.label,
        latencyMs: result.latencyMs,
        reply: String(result.content || '').slice(0, 4000),
        usage: result.usage,
        finishReason: result.finishReason,
      };
    } catch (err) {
      const message = describeProviderError(err, provider);
      recordLlmCall({ purpose: 'test', providerId, modelId: model.id, status: 'error', error: message });
      appendAudit({
        actor: 'platform',
        action: 'models.test',
        target: `${providerId}:${model.id}`,
        detail: `模型连通性测试失败：${message}`,
        risk: 'low',
      });
      // 单模型测试失败属于"预期结果"而非接口错误，返回 200 + ok:false 便于前端展示
      return {
        ok: false,
        providerId,
        modelId: model.id,
        modelLabel: model.label,
        latencyMs: Date.now() - startedAt,
        reply: '',
        usage: null,
        error: message,
      };
    }
  });
}
