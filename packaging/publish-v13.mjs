#!/usr/bin/env node
// 发布 v1.3：Windows 客户端（含 5 个本地模型支持）+ Linux 网页版 + SHA256SUMS
import { readFileSync, existsSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = process.env.GH_TOKEN || '';
const user = process.env.GH_USER || '';
const repo = process.env.GH_REPO || 'ai-native-studio1.0';
if (!token || !user) throw new Error('need GH_TOKEN/GH_USER');

const headers = {
  Authorization: `token ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'AI-Native-Studio-Publisher',
};
const api = 'https://api.github.com';

async function apiJson(method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: body ? { ...headers, 'Content-Type': 'application/json; charset=utf-8' } : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

console.log('[1/5] push main');
if (process.env.SKIP_PUSH === '1') {
  console.log('  SKIP_PUSH=1：跳过 git push（由 GitHub REST API 提交）');
} else {
  execFileSync('git', ['remote', 'remove', 'origin'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${user}/${repo}.git`], { cwd: root, stdio: 'ignore' });
  const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
  execFileSync('git', ['-c', `http.extraheader=AUTHORIZATION: Basic ${b64}`, 'push', '-u', 'origin', 'master:main'], { cwd: root, stdio: 'inherit' });
}

console.log('[2/5] ensure release v1.3');
let release = null;
try {
  release = await apiJson('GET', `/repos/${user}/${repo}/releases/tags/v1.3`);
} catch {
  const notesFile = join(root, '.github', 'RELEASE_NOTES_v1.3.md');
  const body = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : 'AI Native Studio v1.3';
  release = await apiJson('POST', `/repos/${user}/${repo}/releases`, {
    tag_name: 'v1.3',
    name: 'AI Native Studio v1.3 — 5 个本地大模型 + 云端双模式',
    body,
    draft: false,
    prerelease: false,
  });
}
console.log('release:', release.html_url);

async function upload(filePath) {
  if (!existsSync(filePath)) { console.log('skip missing', filePath); return; }
  const name = basename(filePath);
  const assets = await apiJson('GET', `/repos/${user}/${repo}/releases/${release.id}/assets`);
  const old = assets.find((a) => a.name === name);
  if (old) await apiJson('DELETE', `/repos/${user}/${repo}/releases/assets/${old.id}`);
  const bytes = readFileSync(filePath);
  const url = `https://uploads.github.com/repos/${user}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`upload ${name} ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text);
  console.log(`uploaded ${name} (${(bytes.length / 1048576).toFixed(1)} MB) -> ${data.browser_download_url}`);
}

const assets = [
  'AI-Native-Studio-1.3.0-Setup.exe',
  'AI-Native-Studio-1.3.0-Windows-Client.zip',
  'AI-Native-Studio-1.3.0-linux-web-x64.tar.gz',
].map((n) => join(root, 'dist', n));

console.log('[3/5] SHA256SUMS');
const sums = [];
for (const a of assets) {
  if (!existsSync(a)) continue;
  const hash = createHash('sha256').update(readFileSync(a)).digest('hex');
  sums.push(`${hash}  ${basename(a)}`);
}
const sumsFile = join(root, 'dist', 'SHA256SUMS-v1.3.txt');
writeFileSync(sumsFile, sums.join('\n') + '\n', 'utf8');

console.log('[4/5] upload assets');
for (const a of [...assets, sumsFile]) await upload(a);

console.log('[5/5] DONE');
console.log('Release:', release.html_url);
console.log('Sums:', sums.join(' | '));
