#!/usr/bin/env node
// Fast publish v1.1: Windows client Setup + Linux web tar (+ optional Windows portable zip)
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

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

console.log('[1/4] push main');
execFileSync('git', ['remote', 'remove', 'origin'], { cwd: root, stdio: 'ignore' });
execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${user}/${repo}.git`], { cwd: root, stdio: 'ignore' });
const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
execFileSync('git', ['-c', `http.extraheader=AUTHORIZATION: Basic ${b64}`, 'push', '-u', 'origin', 'master:main'], { cwd: root, stdio: 'inherit' });

console.log('[2/4] ensure release v1.1');
let release = null;
try {
  release = await apiJson('GET', `/repos/${user}/${repo}/releases/tags/v1.1`);
} catch {
  const notesFile = join(root, '.github', 'RELEASE_NOTES_v1.1.md');
  const body = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : 'AI Native Studio v1.1';
  release = await apiJson('POST', `/repos/${user}/${repo}/releases`, {
    tag_name: 'v1.1',
    name: 'AI Native Studio v1.1 — Windows 桌面客户端 + Linux 网页版',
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

console.log('[3/4] upload Windows setup');
await upload(join(root, 'dist', 'AI-Native-Studio-1.0.0-Setup.exe'));
console.log('[4/4] upload Linux web');
await upload(join(root, 'dist', 'AI-Native-Studio-1.1-linux-web-x64.tar.gz'));

const extra = join(root, 'dist', 'AI-Native-Studio-1.0.0-Windows-Client.zip');
if (existsSync(extra)) {
  try { await upload(extra); } catch (e) { console.log('portable zip skipped:', e.message.slice(0, 120)); }
}
console.log('DONE:', release.html_url);
