/**
 * config.mjs — 环境变量、路径、模型目录（catalog）与角色路由链。
 *
 * 共享模块：所有后端模块都从这里读取模型目录、API Key（仅服务端使用）与路径。
 * 客户端永远只拿到脱敏后的 key。
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url))); // ai-native-studio/

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  const raw = readFileSync(file, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const value = m[2].trim().replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadDotEnv(join(ROOT, '.env'));
// 桌面 App 模式：Electron 把 .env 放在用户数据目录，并通过 ANS_ENV_FILE 传入
if (process.env.ANS_ENV_FILE) loadDotEnv(process.env.ANS_ENV_FILE);

// 全球网络支持：PROXY_URL 会同时设置 HTTP(S)_PROXY，并让 Node 内置 fetch 走代理
if (process.env.PROXY_URL) {
  const proxy = String(process.env.PROXY_URL).trim();
  if (proxy) {
    if (!process.env.HTTPS_PROXY) process.env.HTTPS_PROXY = proxy;
    if (!process.env.HTTP_PROXY) process.env.HTTP_PROXY = proxy;
    if (!process.env.NODE_USE_ENV_PROXY) process.env.NODE_USE_ENV_PROXY = '1';
  }
}

/* ---------- 本地 / 云端模型目录切换（v1.3） ---------- */
const CLOUD_CATALOG_FILE = join(ROOT, 'src', 'config', 'models.json');
const LOCAL_CATALOG_FILE = join(ROOT, 'src', 'config', 'models.local.json');
let activeModelProfile = process.env.MODEL_PROFILE === 'local' ? 'local' : 'cloud';
let catalogCache = null;

export function setModelProfile(profile) {
  const next = profile === 'local' ? 'local' : 'cloud';
  if (next !== activeModelProfile) {
    activeModelProfile = next;
    catalogCache = null;
  }
  return activeModelProfile;
}

export function getModelProfile() {
  return activeModelProfile;
}

/** 本地目录中的 5 个 Ollama 模型 id（auto 模式探测用） */
export function localModelIds() {
  try {
    const raw = JSON.parse(readFileSync(LOCAL_CATALOG_FILE, 'utf8'));
    return raw.providers.flatMap((p) => p.models.map((m) => m.id));
  } catch {
    return [];
  }
}

const dataDir = process.env.ANS_DATA_DIR ? process.env.ANS_DATA_DIR : join(ROOT, 'data');
mkdirSync(dataDir, { recursive: true });
for (const sub of ['collections', 'uploads', 'workspace', 'backups']) {
  mkdirSync(join(dataDir, sub), { recursive: true });
}

export const config = {
  version: '1.3.0',
  appName: 'AI Native Studio',
  root: ROOT,
  dataDir,
  collectionsDir: join(dataDir, 'collections'),
  uploadsDir: join(dataDir, 'uploads'),
  // 默认直接生活在用户主目录：无需额外设置工作区；可用 ANS_WORKSPACE_DIR 覆盖
  workspaceDir: process.env.ANS_WORKSPACE_DIR || homedir(),
  backupDir: join(dataDir, 'backups'),
  publicDir: join(ROOT, 'public'),
  host: process.env.ANS_HOST || '0.0.0.0',
  port: Number(process.env.PORT || 8787),
  relayBaseURL: (process.env.NLP_BASE_URL || 'http://127.0.0.1:9/v1').replace(/\/+$/, ''),
  get modelProfile() {
    return activeModelProfile;
  },
  ollamaBaseURL: (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/+$/, ''),
  baseURLEnv: 'NLP_BASE_URL',
  startedAt: new Date().toISOString(),
  defaultProfile: process.env.ANS_ROUTING_PROFILE || 'balanced',
  maxRunMs: Number(process.env.ANS_MAX_RUN_MS || 5 * 60 * 1000),
  maxToolRounds: Number(process.env.ANS_MAX_TOOL_ROUNDS || 12),
};

export function loadCatalog() {
  if (catalogCache) return catalogCache;
  const file = activeModelProfile === 'local' ? LOCAL_CATALOG_FILE : CLOUD_CATALOG_FILE;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  // 建立索引
  const providerById = new Map();
  const modelIndex = new Map(); // `${providerId}:${modelId}` -> { provider, model }
  for (const provider of raw.providers) {
    providerById.set(provider.id, provider);
    for (const model of provider.models) modelIndex.set(`${provider.id}:${model.id}`, { provider, model });
  }
  catalogCache = { ...raw, providerById, modelIndex };
  return catalogCache;
}

export function providerApiKey(providerId) {
  const catalog = loadCatalog();
  const provider = catalog.providerById.get(providerId);
  if (!provider) throw new Error(`未知 provider: ${providerId}`);
  // 本地 Ollama 模型无需真实 Key（Ollama 忽略 Authorization）
  if (provider.local) return process.env[provider.keyEnv] || 'ollama-local';
  const key = process.env[provider.keyEnv] || '';
  return key;
}

export function maskKey(key) {
  if (!key) return '';
  if (key.length <= 12) return key.slice(0, 3) + '••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

export function compatBaseURL() {
  return String(process.env.COMPAT_BASE_URL || '').replace(/\/+$/, '');
}

/**
 * 自定义 OpenAI 兼容网关（全球用户可指向 OpenAI / OpenRouter / Groq / 自建 OneAPI 等）。
 * 通过 COMPAT_BASE_URL + COMPAT_API_KEY + COMPAT_MODELS（逗号分隔模型名）配置；
 * 未配置时返回 null，不影响内置 gateway 供应商。
 */
export function compatConfig() {
  const baseURL = compatBaseURL();
  const apiKey = String(process.env.COMPAT_API_KEY || '');
  const models = String(process.env.COMPAT_MODELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!baseURL || !apiKey || !models.length) return null;
  return {
    id: 'compat',
    name: '自定义网关',
    vendor: 'OpenAI Compatible',
    accent: '#9B8CFF',
    note: '通过 COMPAT_BASE_URL / COMPAT_API_KEY / COMPAT_MODELS 配置',
    keyEnv: 'COMPAT_API_KEY',
    baseURL,
    apiKey,
    models: models.map((id) => ({
      id,
      label: id,
      contextWindow: 128000,
      maxOutput: 32768,
      supports: ['chat', 'stream', 'tools', 'vision', 'json'],
      price: { in: 0, out: 0 },
      speed: 'unknown',
      tier: '自定义',
    })),
  };
}

/** 服务端可用的 provider 对象（含明文 key，切勿发送给客户端） */
export function getProvider(providerId) {
  if (providerId === 'compat') {
    const compat = compatConfig();
    return compat ? { ...compat, baseURL: compat.baseURL, apiKey: process.env.COMPAT_API_KEY } : null;
  }
  const catalog = loadCatalog();
  const provider = catalog.providerById.get(providerId);
  if (!provider) return null;
  return {
    ...provider,
    baseURL: provider.local ? config.ollamaBaseURL : config.relayBaseURL,
    apiKey: providerApiKey(providerId),
  };
}

export function listProviders() {
  const catalog = loadCatalog();
  const list = catalog.providers.map((p) => ({
    id: p.id,
    name: p.name,
    vendor: p.vendor,
    accent: p.accent,
    note: p.note,
    keyEnv: p.keyEnv,
    hasKey: Boolean(providerApiKey(p.id)),
    keyMasked: p.local ? '本地模型' : maskKey(providerApiKey(p.id)),
    modelCount: p.models.length,
    local: Boolean(p.local),
  }));
  const compat = activeModelProfile === 'local' ? null : compatConfig();
  if (compat) {
    list.push({
      id: 'compat',
      name: '自定义网关（全球）',
      vendor: 'OpenAI Compatible',
      accent: compat.accent,
      note: compat.note,
      keyEnv: 'COMPAT_API_KEY',
      hasKey: true,
      keyMasked: maskKey(process.env.COMPAT_API_KEY || ''),
      modelCount: compat.models.length,
    });
  }
  return list;
}

export function getModel(providerId, modelId) {
  const entry = loadCatalog().modelIndex.get(`${providerId}:${modelId}`);
  return entry || null;
}

/** 角色路由链：[[providerId, modelId], ...] */
export function roleChain(role, profile = config.defaultProfile) {
  const catalog = loadCatalog();
  const roleConfig = catalog.roles[role];
  if (!roleConfig) throw new Error(`未知角色: ${role}`);
  const chain = roleConfig[profile] || roleConfig[catalog.defaultProfile] || Object.values(roleConfig)[0];
  const candidates = chain.map(([providerId, modelId]) => {
    const entry = getModel(providerId, modelId);
    if (!entry) throw new Error(`模型目录缺少 ${providerId}:${modelId}`);
    return { providerId, modelId, provider: entry.provider, model: entry.model };
  });
  // 全球可用：把自定义 OpenAI 兼容网关追加为兜底候选（图像生成角色与本地模式除外）
  if (role !== 'image' && activeModelProfile !== 'local') {
    const compat = compatConfig();
    if (compat) {
      for (const model of compat.models) {
        candidates.push({ providerId: 'compat', modelId: model.id, provider: compat, model });
      }
    }
  }
  return candidates;
}

export function listProfiles() {
  return loadCatalog().profiles;
}

/** 根据 usage 估算成本（美元，按 models.json 中的估算单价） */
export function estimateCost(providerId, modelId, usage = {}) {
  const entry = getModel(providerId, modelId);
  const price = entry?.model?.price;
  if (!price) return 0;
  const inTok = usage.promptTokens || usage.inputTokens || 0;
  const outTok = usage.completionTokens || usage.outputTokens || 0;
  return (inTok / 1_000_000) * (price.in || 0) + (outTok / 1_000_000) * (price.out || 0);
}

/** 模型是否支持某能力 */
export function supports(providerId, modelId, capability) {
  const entry = getModel(providerId, modelId);
  return Boolean(entry?.model?.supports?.includes(capability));
}
