#!/usr/bin/env node
/**
 * 通过 GitHub REST API 把本地 HEAD 的完整工作树同步到远端 main（不依赖 git fetch/push 的 github.com:443）。
 * 适用于 github.com 被网络阻断、但 api.github.com 可达的环境。
 * 通用算法：对比远端 main 的 tree 与本地 HEAD 的 tree，仅上传有差异的文件（含新增/删除），
 * 然后创建 tree → commit → 更新 ref；不要求本地 commit 的 parent 等于远端。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = process.env.GH_TOKEN || '';
const user = process.env.GH_USER || '';
const repo = process.env.GH_REPO || 'ai-native-studio1.0';
if (!token || !user) throw new Error('need GH_TOKEN/GH_USER');
const api = 'https://api.github.com';
const H = { Authorization: `token ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Native-Studio-Publisher' };

async function gh(method, path, body) {
  const res = await fetch(`${api}${path}`, { method, headers: body ? { ...H, 'Content-Type': 'application/json; charset=utf-8' } : H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}
const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=false', ...a], { cwd: root, encoding: 'utf8' }).trim();

const localHead = git('rev-parse', 'HEAD');
const message = execFileSync('git', ['log', '-1', '--pretty=%B', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

const ref = await gh('GET', `/repos/${user}/${repo}/git/ref/heads/main`);
const baseSha = ref.object.sha;
const baseCommit = await gh('GET', `/repos/${user}/${repo}/git/commits/${baseSha}`);
console.log('local HEAD:', localHead, '| remote main:', baseSha);

// remote tree map
const remoteTree = new Map();
let treeResp;
let page = 1;
do {
  treeResp = await gh('GET', `/repos/${user}/${repo}/git/trees/${baseCommit.tree.sha}?recursive=1`);
  for (const e of treeResp.tree || []) if (e.type === 'blob') remoteTree.set(e.path, { sha: e.sha, mode: e.mode });
} while (treeResp.truncated && ++page < 20);
console.log('remote tree entries:', remoteTree.size, '| truncated:', Boolean(treeResp.truncated));

// local HEAD tree map (actual unicode paths)
const localTree = new Map();
for (const line of git('ls-tree', '-r', 'HEAD').split(/\r?\n/)) {
  const m = line.match(/^(\d+)\s+blob\s+([0-9a-f]+)\t(.+)$/);
  if (m) localTree.set(m[3], { mode: m[1], sha: m[2] });
}
console.log('local tree entries:', localTree.size);

const entries = [];
const changed = [];
for (const [p, v] of localTree) {
  const r = remoteTree.get(p);
  if (!r || r.sha !== v.sha || r.mode !== v.mode) changed.push(p);
}
const deleted = [...remoteTree.keys()].filter((p) => !localTree.has(p));
console.log(`changed: ${changed.length} | deleted: ${deleted.length}`);

const BATCH = 6;
for (let i = 0; i < changed.length; i += BATCH) {
  await Promise.all(changed.slice(i, i + BATCH).map(async (p) => {
    const abs = join(root, p);
    const content = readFileSync(abs);
    const blob = await gh('POST', `/repos/${user}/${repo}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' });
    entries.push({ path: p, mode: localTree.get(p).mode, type: 'blob', sha: blob.sha });
    if (changed.length <= 40) console.log(`  M ${p} (${content.length}b)`);
  }));
  if (changed.length > 40) console.log(`  uploaded ${Math.min(i + BATCH, changed.length)}/${changed.length}...`);
}
for (const p of deleted) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });

if (!entries.length) { console.log('no changes to push'); process.exit(0); }
const tree = await gh('POST', `/repos/${user}/${repo}/git/trees`, { base_tree: baseCommit.tree.sha, tree: entries });
console.log('new tree:', tree.sha);
const commit = await gh('POST', `/repos/${user}/${repo}/git/commits`, { message, tree: tree.sha, parents: [baseSha] });
console.log('new commit:', commit.sha);
await gh('PATCH', `/repos/${user}/${repo}/git/refs/heads/main`, { sha: commit.sha, force: false });
console.log('main updated ->', commit.sha);
console.log('DONE');
