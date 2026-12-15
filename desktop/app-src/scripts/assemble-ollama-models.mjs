#!/usr/bin/env node
/**
 * 把从 ModelScope 下载的 GGUF 装配为 Ollama 本地模型（使用 Ollama 官方 registry 的
 * template / params / system / license 与 config，仅替换 model 权重层）。
 *
 * 为什么：Ollama 官方 registry 在本网络只有 ~0.25MB/s，ModelScope 镜像可达 6-9MB/s。
 * 装配结果与 `ollama pull` 等价（模型名一致）：deepseek-r1:1.5b / qwen2.5:3b /
 * qwen2.5-coder:3b / gemma3:1b / llama3.2:3b。
 *
 * 用法：node scripts/assemble-ollama-models.mjs
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync, statSync, createReadStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestDir = join(root, 'dist', 'ollama-manifests');
const cacheDir = join(root, 'dist', 'models-cache');
const modelsRoot = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models');
const blobsDir = join(modelsRoot, 'blobs');
const manifestRoot = join(modelsRoot, 'manifests', 'registry.ollama.ai', 'library');

const items = [
  { provider: 'deepseek', model: 'deepseek-r1', tag: '1.5b', manifest: 'deepseek-deepseek-r1-1.5b.json', gguf: 'DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf' },
  { provider: 'chatgpt', model: 'qwen2.5', tag: '3b', manifest: 'chatgpt-qwen2.5-3b.json', gguf: 'qwen2.5-3b-instruct-q4_k_m.gguf' },
  { provider: 'claude', model: 'qwen2.5-coder', tag: '3b', manifest: 'claude-qwen2.5-coder-3b.json', gguf: 'qwen2.5-coder-3b-instruct-q4_k_m.gguf' },
  { provider: 'gemini', model: 'gemma3', tag: '1b', manifest: 'gemini-gemma3-1b.json', gguf: 'gemma-3-1b-it-Q4_K_M.gguf' },
  { provider: 'grok', model: 'llama3.2', tag: '3b', manifest: 'grok-llama3.2-3b.json', gguf: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf' },
];

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(file);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

mkdirSync(blobsDir, { recursive: true });
let ok = 0;
for (const it of items) {
  const ggufPath = join(cacheDir, it.gguf);
  const mfPath = join(manifestDir, it.manifest);
  if (!existsSync(ggufPath) || !existsSync(mfPath)) {
    console.log(`[skip] ${it.model}:${it.tag} (missing ${!existsSync(ggufPath) ? 'gguf' : 'manifest'})`);
    continue;
  }
  const ggufSize = statSync(ggufPath).size;
  if (ggufSize < 500 * 1024 * 1024) {
    console.log(`[skip] ${it.model}:${it.tag} (gguf incomplete: ${(ggufSize / 1048576).toFixed(1)} MB)`);
    continue;
  }
  const digest = await sha256File(ggufPath);
  console.log(`\n[${it.provider} → ${it.model}:${it.tag}] gguf ${(ggufSize / 1048576).toFixed(1)} MB sha256=${digest.slice(0, 12)}…`);

  const manifest = JSON.parse(readFileSync(mfPath, 'utf8'));
  const modelLayer = manifest.layers.find((l) => /image\.model/.test(l.mediaType));
  if (!modelLayer) throw new Error(`no model layer in ${mfPath}`);
  const oldDigest = modelLayer.digest; // sha256:...
  modelLayer.digest = `sha256:${digest}`;
  modelLayer.size = ggufSize;

  // 更新 config blob（rootfs.diff_ids 里的旧权重 digest → 新 digest），并生成新的 config blob
  const cfgBlobPath = join(blobsDir, `sha256-${manifest.config.digest.slice(7)}`);
  const cfg = JSON.parse(readFileSync(cfgBlobPath, 'utf8'));
  if (cfg.rootfs?.diff_ids) {
    cfg.rootfs.diff_ids = cfg.rootfs.diff_ids.map((d) => (d === oldDigest ? `sha256:${digest}` : d));
  }
  const cfgText = JSON.stringify(cfg);
  const cfgDigest = createHash('sha256').update(cfgText).digest('hex');
  const cfgPath = join(blobsDir, `sha256-${cfgDigest}`);
  writeFileSync(cfgPath, cfgText);
  manifest.config.digest = `sha256:${cfgDigest}`;
  manifest.config.size = Buffer.byteLength(cfgText);

  // 移动 GGUF 到 Ollama blob 存储（同盘 rename 秒完成；失败则复制）
  const blobPath = join(blobsDir, `sha256-${digest}`);
  if (!existsSync(blobPath)) {
    try {
      renameSync(ggufPath, blobPath);
    } catch {
      copyFileSync(ggufPath, blobPath);
    }
  }

  // 写入 manifest
  const destDir = join(manifestRoot, it.model);
  mkdirSync(destDir, { recursive: true });
  const dest = join(destDir, it.tag);
  writeFileSync(dest, JSON.stringify(manifest));
  console.log(`  → manifest: ${dest}`);
  console.log(`  → blob: sha256-${digest.slice(0, 16)}… (${(ggufSize / 1048576).toFixed(1)} MB)`);
  ok += 1;
}
console.log(`\nDONE: ${ok}/${items.length} models assembled.`);
if (ok !== items.length) process.exitCode = 1;
