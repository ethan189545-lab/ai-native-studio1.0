#!/usr/bin/env node
// 发布 v1.4：Linux x64 + macOS arm64 + macOS x64 桌面客户端资产（上传用 curl，避免 Node fetch 大文件超时）
// 前置：已通过 push-via-api.mjs 更新 main；本脚本创建 release v1.4 并上传资产 + SHA256SUMS-v1.4.txt。
import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = process.env.GH_TOKEN || '';
const user = process.env.GH_USER || '';
const repo = process.env.GH_REPO || 'ai-native-studio1.0';
if (!token || !user) throw new Error('need GH_TOKEN/GH_USER');
const headers = { Authorization: `token ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Native-Studio-Publisher' };
const api = 'https://api.github.com';

async function apiJson(method, path, body) {
  const res = await fetch(`${api}${path}`, { method, headers: body ? { ...headers, 'Content-Type': 'application/json; charset=utf-8' } : headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

console.log('[1/4] ensure release v1.4');
let release = null;
try {
  release = await apiJson('GET', `/repos/${user}/${repo}/releases/tags/v1.4`);
  console.log('existing release:', release.html_url);
} catch {
  const notesFile = join(root, '.github', 'RELEASE_NOTES_v1.4.md');
  const body = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : 'AI Native Studio v1.4';
  release = await apiJson('POST', `/repos/${user}/${repo}/releases`, {
    tag_name: 'v1.4',
    name: 'AI Native Studio v1.4 — Linux 桌面客户端 + macOS 桌面客户端（Apple Silicon / Intel）',
    body,
    draft: false,
    prerelease: false,
    target_commitish: 'main',
  });
  console.log('created:', release.html_url);
}

const files = [
  'AI-Native-Studio-1.4.0-linux-x64.tar.gz',
  'AI-Native-Studio-1.4.0-macos-arm64.tar.gz',
  'AI-Native-Studio-1.4.0-macos-x64.tar.gz',
].map((n) => join(root, 'dist', n));

console.log('[2/4] SHA256SUMS');
const sums = [];
for (const f of files) {
  const h = createHash('sha256').update(readFileSync(f)).digest('hex');
  sums.push(`${h}  ${basename(f)}`);
  console.log(`  ${h.slice(0, 16)}…  ${basename(f)}  (${(statSync(f).size / 1048576).toFixed(1)} MB)`);
}
const sumsFile = join(root, 'dist', 'SHA256SUMS-v1.4.txt');
writeFileSync(sumsFile, sums.join('\n') + '\n', 'utf8');

console.log('[3/4] upload assets (curl, HTTP/1.1)');
const uploadList = [...files, sumsFile];
for (const file of uploadList) {
  const name = basename(file);
  const assets = await apiJson('GET', `/repos/${user}/${repo}/releases/${release.id}/assets`);
  const old = assets.find((a) => a.name === name);
  if (old) {
    console.log(`  removing existing ${name}`);
    await apiJson('DELETE', `/repos/${user}/${repo}/releases/assets/${old.id}`);
  }
  const url = `https://uploads.github.com/repos/${user}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
  console.log(`  uploading ${name} (${(statSync(file).size / 1048576).toFixed(1)} MB)...`);
  const t0 = Date.now();
  const out = execFileSync('curl.exe', ['-sS', '--http1.1', '--retry', '3', '--retry-delay', '5', '-m', '1200', '-X', 'POST', '-H', `Authorization: token ${token}`, '-H', 'Accept: application/vnd.github+json', '-H', 'User-Agent: AI-Native-Studio-Publisher', '-H', 'Content-Type: application/octet-stream', '--data-binary', `@${file}`, url], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  let data = null;
  try { data = JSON.parse(out); } catch { /* ignore */ }
  if (!data || !data.browser_download_url) throw new Error(`upload ${name} failed: ${String(out).slice(0, 300)}`);
  console.log(`  uploaded in ${Math.round((Date.now() - t0) / 1000)}s -> ${data.browser_download_url}`);
}

console.log('[4/4] verify');
const final = await apiJson('GET', `/repos/${user}/${repo}/releases/tags/v1.4`);
for (const a of final.assets) console.log(`  ${a.name} | ${(a.size / 1048576).toFixed(1)} MB | ${a.state}`);
console.log('DONE:', final.html_url);
console.log('SUMS:', sums.join(' | '));
