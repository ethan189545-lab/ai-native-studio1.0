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

const dataDir = process.env.ANS_DATA_DIR ? process.env.ANS_DATA_DIR : join(ROOT, 'data');
mkdirSync(dataDir, { recursive: true });
for (const sub of ['collections', 'uploads', 'workspace', 'backups']) {
  mkdirSync(join(dataDir, sub), { recursive: true });
}

export const config = {
  version: '1.0.0',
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
  relayBaseURL: (process.env.NLP_BASE_URL || 'https://www.11nlp.com/v1').replace(/\/+$/, ''),
  baseURLEnv: 'NLP_BASE_URL',
  startedAt: new Date().toISOString(),
  defaultProfile: process.env.ANS_ROUTING_PROFILE || 'balanced',
  maxRunMs: Number(process.env.ANS_MAX_RUN_MS || 5 * 60 * 1000),
  maxToolRounds: Number(process.env.ANS_MAX_TOOL_ROUNDS || 12),
};

let catalogCache = null;

export function loadCatalog() {
  if (catalogCache) return catalogCache;
  const file = join(ROOT, 'src', 'config', 'models.json');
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
  const key = process.env[provider.keyEnv] || '';
  return key;
}

export function maskKey(key) {
  if (!key) return '';
  if (key.length <= 12) return key.slice(0, 3) + '••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

/** 服务端可用的 provider 对象（含明文 key，切勿发送给客户端） */
export function getProvider(providerId) {
  const catalog = loadCatalog();
  const provider = catalog.providerById.get(providerId);
  if (!provider) return null;
  return {
    ...provider,
    baseURL: config.relayBaseURL,
    apiKey: providerApiKey(providerId),
  };
}

export function listProviders() {
  const catalog = loadCatalog();
  return catalog.providers.map((p) => ({
    id: p.id,
    name: p.name,
    vendor: p.vendor,
    accent: p.accent,
    note: p.note,
    keyEnv: p.keyEnv,
    hasKey: Boolean(providerApiKey(p.id)),
    keyMasked: maskKey(providerApiKey(p.id)),
    modelCount: p.models.length,
  }));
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
  return chain.map(([providerId, modelId]) => {
    const entry = getModel(providerId, modelId);
    if (!entry) throw new Error(`模型目录缺少 ${providerId}:${modelId}`);
    return { providerId, modelId, provider: entry.provider, model: entry.model };
  });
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
