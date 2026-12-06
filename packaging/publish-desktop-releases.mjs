#!/usr/bin/env node
/**
 * 发布桌面 App 三平台 Release 资产：
 *   v1.0.0 → Windows Setup.exe（桌面版）
 *   v1.1   → Linux 桌面 App tar.gz
 *   v1.2   → macOS 桌面 App tar.gz
 *
 * 用法（项目根目录）：
 *   $env:GH_TOKEN="ghp_xxx"; $env:GH_USER="you"; node packaging/publish-desktop-releases.mjs
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = process.env.GH_TOKEN || '';
const user = process.env.GH_USER || '';
const repo = process.env.GH_REPO || 'ai-native-studio1.0';
if (!token || !user) throw new Error('需要 GH_TOKEN / GH_USER');

const api = 'https://api.github.com';
const headers = {
  Authorization: `token ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'AI-Native-Studio-Publisher',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiJson(method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`GitHub API ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function ensureRelease(version, name, notesFile) {
  const tag = `v${version}`;
  try {
    return await apiJson('GET', `/repos/${user}/${repo}/releases/tags/${tag}`);
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  const notes = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : `AI Native Studio ${tag}`;
  console.log(`  creating release ${tag}`);
  return apiJson('POST', `/repos/${user}/${repo}/releases`, {
    tag_name: tag,
    name: `AI Native Studio ${tag}`,
    body: notes,
    draft: false,
    prerelease: false,
  });
}

async function uploadAsset(release, filePath) {
  if (!existsSync(filePath)) throw new Error(`asset missing: ${filePath}`);
  const name = basename(filePath);
  const assets = await apiJson('GET', `/repos/${user}/${repo}/releases/${release.id}/assets`);
  const existing = assets.find((a) => a.name === name);
  if (existing) {
    console.log(`  removing existing asset ${name}`);
    await apiJson('DELETE', `/repos/${user}/${repo}/releases/assets/${existing.id}`);
    await sleep(300);
  }
  const bytes = readFileSync(filePath);
  const res = await fetch(`https://uploads.github.com/repos/${user}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AI-Native-Studio-Publisher',
      'Content-Type': 'application/octet-stream',
    },
    body: bytes,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`upload ${name} failed ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text);
  console.log(`  uploaded ${name} (${(bytes.length / 1024 / 1024).toFixed(1)} MB) -> ${data.browser_download_url}`);
  return data;
}

console.log('[1/5] Push current main');
execFileSync('git', ['remote', 'remove', 'origin'], { cwd: root, stdio: 'ignore' });
execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${user}/${repo}.git`], { cwd: root, stdio: 'ignore' });
const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
execFileSync('git', ['-c', `http.extraheader=AUTHORIZATION: Basic ${b64}`, 'push', '-u', 'origin', 'master:main'], { cwd: root, stdio: 'inherit' });

const winExe = join(root, 'dist', 'AI-Native-Studio-1.0.0-Setup.exe');
const winPayload = join(root, 'dist', 'AI-Native-Studio-1.0.0-Desktop-win-x64.zip');
const linuxTar = join(root, 'dist', 'AI-Native-Studio-1.1-linux-x64.tar.gz');
const macTar = join(root, 'dist', 'AI-Native-Studio-1.2-macos.tar.gz');

console.log('[2/5] v1.0.0 Windows desktop assets');
let release = await ensureRelease('1.0.0', 'v1.0.0', join(root, '.github', 'RELEASE_NOTES_v1.0.0.md'));
if (existsSync(winExe)) await uploadAsset(release, winExe);
if (existsSync(winPayload)) await uploadAsset(release, winPayload);

console.log('[3/5] v1.1 Linux');
release = await ensureRelease('1.1', 'v1.1', join(root, '.github', 'RELEASE_NOTES_v1.1.md'));
await uploadAsset(release, linuxTar);

console.log('[4/5] v1.2 macOS');
release = await ensureRelease('1.2', 'v1.2', join(root, '.github', 'RELEASE_NOTES_v1.2.md'));
await uploadAsset(release, macTar);

console.log('[5/5] Done');
console.log(`Releases: https://github.com/${user}/${repo}/releases`);
