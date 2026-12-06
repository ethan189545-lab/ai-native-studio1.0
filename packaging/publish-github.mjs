#!/usr/bin/env node
/**
 * publish-github.mjs — 把仓库发布到 GitHub 并创建 Release 上传安装包。
 * 用法（在项目根目录）：
 *   PowerShell: $env:GH_TOKEN="ghp_xxx"; $env:GH_USER="your-name"; node packaging/publish-github.mjs
 *   Bash:       GH_TOKEN=ghp_xxx GH_USER=your-name node packaging/publish-github.mjs
 * 可选环境变量：GH_REPO（默认 ai-native-studio）、VERSION（默认 1.0.0）
 *
 * 这是 packaging/publish-github.ps1 的 Node 版本：Windows PowerShell 5.1 的
 * ConvertTo-Json/UTF-8 上传在中文 Release Notes 与 36MB 安装包场景不可靠，故用 Node 实现。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = process.env.GH_TOKEN || '';
const user = process.env.GH_USER || '';
const repo = process.env.GH_REPO || 'ai-native-studio';
const version = process.env.VERSION || '1.0.0';
const branch = process.env.GH_BRANCH || 'main';

if (!token) throw new Error('缺少 GH_TOKEN 环境变量');
if (!user) throw new Error('缺少 GH_USER 环境变量');

const api = 'https://api.github.com';
const headers = {
  Authorization: `token ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'AI-Native-Studio-Publisher',
};

async function gh(path, options = {}) {
  const res = await fetch(`${api}${path}`, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`GitHub API ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function apiJson(method, path, body) {
  return gh(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

console.log(`[1/5] 创建/确认仓库 ${user}/${repo}`);
try {
  await apiJson('POST', '/user/repos', {
    name: repo,
    description: 'AI Native Studio - local-first, zero-dependency, multi-model AI Native company cockpit',
    private: false,
    has_issues: true,
    has_projects: false,
    has_wiki: false,
    auto_init: false,
  });
  console.log('  repository created');
} catch (err) {
  if (err.status === 422) console.log('  repository already exists, continue');
  else throw err;
}

console.log(`[2/5] 推送代码到分支 ${branch}`);
execFileSync('git', ['remote', 'remove', 'origin'], { cwd: root, stdio: 'ignore' });
execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${user}/${repo}.git`], { cwd: root, stdio: 'ignore' });
const b64 = Buffer.from(`x-access-token:${token}`).toString('base64');
execFileSync('git', ['-c', `http.extraheader=AUTHORIZATION: Basic ${b64}`, 'push', '-u', 'origin', `master:${branch}`], { cwd: root, stdio: 'inherit' });

console.log('[3/5] 设置仓库 topics');
try {
  await apiJson('PUT', `/repos/${user}/${repo}/topics`, {
    names: ['ai-native', 'ai-agent', 'multi-agent', 'llm', 'openai', 'rag', 'nodejs', 'zero-dependency', 'local-first'],
  });
} catch (err) {
  console.log(`  topics skipped: ${err.message}`);
}

console.log(`[4/5] 创建 Release v${version}`);
const notesFile = join(root, '.github', `RELEASE_NOTES_v${version}.md`);
const notes = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : `AI Native Studio v${version}`;
let release;
try {
  release = await apiJson('POST', `/repos/${user}/${repo}/releases`, {
    tag_name: `v${version}`,
    name: `AI Native Studio v${version} — 公司运转台`,
    body: notes,
    draft: false,
    prerelease: false,
  });
} catch (err) {
  if (err.status === 422) {
    console.log('  release already exists, fetching');
    release = await apiJson('GET', `/repos/${user}/${repo}/releases/tags/v${version}`);
  } else throw err;
}
console.log('  release:', release.html_url);

console.log('[5/5] 上传安装包附件');
const zipPath = join(root, 'dist', `AI-Native-Studio-${version}-win-x64.zip`);
if (!existsSync(zipPath)) throw new Error(`安装包不存在: ${zipPath}（先运行 packaging/build-portable.ps1）`);
const assetName = `AI-Native-Studio-${version}-win-x64.zip`;
const bytes = readFileSync(zipPath);
const uploadRes = await fetch(`https://uploads.github.com/repos/${user}/${repo}/releases/${release.id}/assets?name=${assetName}`, {
  method: 'POST',
  headers: {
    Authorization: `token ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AI-Native-Studio-Publisher',
    'Content-Type': 'application/zip',
  },
  body: bytes,
});
const uploadText = await uploadRes.text();
let asset = {};
try { asset = uploadText ? JSON.parse(uploadText) : {}; } catch { asset = { raw: uploadText }; }
if (!uploadRes.ok) throw new Error(`Upload failed ${uploadRes.status}: ${uploadText.slice(0, 300)}`);

console.log('');
console.log('==============================================');
console.log(`Repository: https://github.com/${user}/${repo}`);
console.log(`Release:    ${release.html_url}`);
console.log(`Installer:  ${asset.browser_download_url || '(see release page)'} (${(bytes.length / 1024 / 1024).toFixed(1)} MB)`);
console.log('==============================================');
