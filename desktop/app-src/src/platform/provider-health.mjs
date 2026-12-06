/**
 * provider-health.mjs — 模型供应商健康检查（真实探测 + 10 分钟内存缓存）。
 *
 * 设计要点（对应 CONTRACT §6）：
 * 1) 对其他供应商：真实请求 GET /models，记录延迟 / 错误，缓存 10 分钟内复用；
 * 2) 对 models.json 中 restricted 的分组（Claude）：/models 可能仍返回 200，
 *    单纯看 /models 会把"受限"误报为"健康"。因此额外做一次最小 chat 探测，
 *    拿到上游 403 后健康状态显示 error 并给出中文"受限"说明，默认路由本就会跳过；
 * 3) 任何错误都转成用户可读的中文，不包含任何 Key 明文。
 */
import { loadCatalog, getProvider } from '../config.mjs';
import { listModels, chat } from '../llm/client.mjs';
import { appendAudit } from '../audit.mjs';

/** 缓存有效期：10 分钟 */
export const HEALTH_TTL_MS = 10 * 60 * 1000;
/** 单次探测超时 */
const PROBE_TIMEOUT_MS = 20000;
const PROBE_CHAT_TIMEOUT_MS = 30000;

/** @type {Map<string, object>} providerId -> 健康记录 */
const cache = new Map();
/** @type {Map<string, Promise<object>>} 进行中的探测（去重，避免并发重复请求上游） */
const inflight = new Map();
let lastRefreshAt = null;
let warmupPromise = null;

const nowIso = () => new Date().toISOString();

function firstChatModel(provider) {
  return (provider.models || []).find((m) => (m.supports || []).includes('chat'));
}

/**
 * 把 LLMError / 网络错误转成中文提示。restricted 供应商单独说明"受限"。
 */
export function describeProviderError(err, provider) {
  const status = err?.status;
  const raw = String(err?.message || err || '未知错误').slice(0, 300);
  if (provider?.restricted) {
    if (status === 403) {
      return '受限：该分组 Key 仅限官方客户端直连（上游返回 HTTP 403 内容策略/权限限制），默认路由已自动跳过';
    }
    if (status === 401) return '受限：该分组认证被拒绝（401），默认路由已自动跳过';
    return `受限：该供应商分组不可直连（${status ? `HTTP ${status}` : raw}），默认路由已自动跳过`;
  }
  if (status === 401) return '认证失败（401）：API Key 无效或已过期，请检查 .env';
  if (status === 403) return '上游拒绝访问（403）：当前 Key 可能没有该分组的调用权限';
  if (status === 404) return '接口不存在（404）：上游网关路径或模型不可用';
  if (status === 429) return '上游限流（429）：该分组当前被限流，请稍后刷新重试';
  if (typeof status === 'number' && status >= 500) return `上游服务异常（HTTP ${status}），请稍后重试`;
  if (/超时|timeout|aborted/i.test(raw)) return '探测超时：上游响应过慢或网络不可达';
  if (/network|fetch|ENOTFOUND|ECONN|EAI_AGAIN/i.test(raw)) return `网络错误：无法连接上游网关（${raw}）`;
  return `探测失败：${raw}`;
}

/** 对单个供应商做真实探测（不读写缓存） */
async function probeOne(providerId) {
  const provider = getProvider(providerId);
  if (!provider) {
    return {
      providerId,
      status: 'error',
      latencyMs: 0,
      checkedAt: nowIso(),
      checkedAtMs: Date.now(),
      restricted: false,
      probe: 'models',
      error: `未知模型供应商: ${providerId}`,
    };
  }
  const base = {
    providerId,
    restricted: Boolean(provider.restricted),
    checkedAt: nowIso(),
    checkedAtMs: Date.now(),
  };
  if (!provider.apiKey) {
    return {
      ...base,
      status: 'error',
      latencyMs: 0,
      probe: 'models',
      error: `未配置 API Key（环境变量 ${provider.keyEnv}）`,
    };
  }
  const startedAt = Date.now();
  try {
    const listed = await listModels(providerId, { timeoutMs: PROBE_TIMEOUT_MS });
    let health = {
      status: 'ok',
      latencyMs: listed.latencyMs,
      probe: 'models',
      modelCount: listed.models.length,
      modelsSample: listed.models.slice(0, 5),
    };
    // restricted 分组：/models 可能是通用接口，必须再验证一次真实补全能力
    if (provider.restricted) {
      const model = firstChatModel(provider);
      if (!model) {
        return {
          ...base,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          probe: 'models',
          modelCount: listed.models.length,
          error: '受限：该分组未配置可对话模型',
        };
      }
      try {
        await chat({
          providerId,
          modelId: model.id,
          messages: [{ role: 'user', content: '健康检查：请只回复 OK' }],
          maxTokens: 8,
          temperature: 0,
          timeoutMs: PROBE_CHAT_TIMEOUT_MS,
        });
        // 万一该分组真的可用，就如实显示 ok（不强行标错）
        health = {
          status: 'ok',
          latencyMs: Date.now() - startedAt,
          probe: 'models+chat',
          modelCount: listed.models.length,
          modelsSample: listed.models.slice(0, 5),
        };
      } catch (chatErr) {
        return {
          ...base,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          probe: 'models+chat',
          modelCount: listed.models.length,
          error: describeProviderError(chatErr, provider),
        };
      }
    }
    return { ...base, ...health };
  } catch (err) {
    return {
      ...base,
      status: 'error',
      latencyMs: Date.now() - startedAt,
      probe: 'models',
      error: describeProviderError(err, provider),
    };
  }
}

/** 发起探测（同一 providerId 的并发请求复用同一个 Promise） */
function kick(providerId) {
  const running = inflight.get(providerId);
  if (running) return running;
  const promise = probeOne(providerId)
    .catch((err) => ({
      providerId,
      status: 'error',
      latencyMs: 0,
      checkedAt: nowIso(),
      checkedAtMs: Date.now(),
      probe: 'models',
      error: describeProviderError(err, getProvider(providerId)),
    }))
    .then((health) => {
      cache.set(providerId, health);
      return health;
    })
    .finally(() => {
      inflight.delete(providerId);
    });
  inflight.set(providerId, promise);
  return promise;
}

/** 取缓存健康快照（永远不会触发网络请求） */
export function getCachedHealth(providerId) {
  return cache.get(providerId) || null;
}

/**
 * 所有供应商的健康快照。默认在缓存缺失/过期时后台触发刷新（不阻塞返回）。
 * @returns {Record<string, {status:'ok'|'error'|'unknown', latencyMs?:number, checkedAt?:string|null, error?:string, restricted?:boolean, probe?:string, modelCount?:number}>}
 */
export function getHealthMap({ autoProbe = true } = {}) {
  const catalog = loadCatalog();
  const out = {};
  const stale = [];
  for (const provider of catalog.providers) {
    const cached = cache.get(provider.id);
    if (!cached) {
      out[provider.id] = { status: 'unknown', checkedAt: null };
      if (autoProbe) stale.push(provider.id);
      continue;
    }
    out[provider.id] = {
      status: cached.status,
      latencyMs: cached.latencyMs,
      checkedAt: cached.checkedAt,
      restricted: cached.restricted,
      probe: cached.probe,
      modelCount: cached.modelCount,
      ...(cached.error ? { error: cached.error } : {}),
    };
    if (autoProbe && Date.now() - (cached.checkedAtMs || 0) > HEALTH_TTL_MS) stale.push(provider.id);
  }
  for (const id of stale) kick(id);
  return out;
}

/**
 * 启动预热：后台真实探测所有供应商。首个 /api/models 请求会等待最多 timeoutMs，
 * 之后一律走 10 分钟缓存。
 */
export function warmupHealth({ timeoutMs = 4000 } = {}) {
  if (!warmupPromise) {
    const ids = loadCatalog().providers.map((p) => p.id);
    warmupPromise = Promise.allSettled(ids.map((id) => kick(id)))
      .then(() => {
        lastRefreshAt = nowIso();
      })
      .catch(() => {});
  }
  const timeout = new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
  });
  return Promise.race([warmupPromise, timeout]);
}

/**
 * 强制刷新健康状态（/api/models/refresh 使用）。
 * @param {string} [providerId] 只刷新指定供应商；不传则刷新全部
 */
export async function refreshHealth(providerId) {
  const catalog = loadCatalog();
  if (providerId && !catalog.providerById.get(providerId)) {
    throw Object.assign(new Error(`未知模型供应商: ${providerId}`), { status: 404 });
  }
  const ids = providerId ? [providerId] : catalog.providers.map((p) => p.id);
  const results = await Promise.all(
    ids.map(async (id) => {
      // 强制绕过 TTL
      cache.delete(id);
      return kick(id);
    }),
  );
  lastRefreshAt = nowIso();
  const okCount = results.filter((r) => r && r.status === 'ok').length;
  const errorCount = results.length - okCount;
  appendAudit({
    actor: 'platform',
    action: 'models.refresh',
    target: providerId || 'all',
    detail: `刷新模型供应商健康：正常 ${okCount} 个，异常/受限 ${errorCount} 个`,
    risk: 'low',
  });
  return getHealthMap({ autoProbe: false });
}

export function getLastRefreshAt() {
  return lastRefreshAt;
}

/** 清理缓存（测试/诊断用，不对外暴露路由） */
export function clearHealthCache() {
  cache.clear();
  lastRefreshAt = null;
  warmupPromise = null;
}
