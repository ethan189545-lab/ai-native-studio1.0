#!/usr/bin/env node
/**
 * 通过 GitHub REST API 把本地 HEAD 的内容提交到远端 main（不依赖 git push 的 github.com:443）。
 * 适用于 github.com 被网络阻断、但 api.github.com 可达的环境。
 */
import { readFileSync } from 'node:fs';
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
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();

const localHead = git('rev-parse', 'HEAD');
const localParent = git('rev-parse', 'HEAD^');
const localTree = git('rev-parse', 'HEAD^{tree}');
const message = execFileSync('git', ['log', '-1', '--pretty=%B', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

console.log('local head:', localHead, 'parent:', localParent, 'tree:', localTree);
const ref = await gh('GET', `/repos/${user}/${repo}/git/ref/heads/main`);
const baseSha = ref.object.sha;
console.log('remote main:', baseSha);
if (baseSha === localHead) { console.log('remote already at local HEAD; nothing to push'); process.exit(0); }
if (baseSha !== localParent) {
  console.error('WARN: remote main is not local parent; aborting to avoid overwriting remote changes.');
  process.exit(1);
}
const baseCommit = await gh('GET', `/repos/${user}/${repo}/git/commits/${baseSha}`);

// diff base..HEAD (no renames)
const names = git('diff', '--name-status', '--no-renames', baseSha, localHead).split(/\r?\n/).filter(Boolean);
const treeInfo = new Map();
for (const line of git('ls-tree', '-r', localHead).split(/\r?\n/)) {
  const m = line.match(/^(\d+)\s+blob\s+[0-9a-f]+\t(.+)$/);
  if (m) treeInfo.set(m[2], m[1]);
}
console.log(`changed files: ${names.length}`);

const entries = [];
const BATCH = 6;
for (let i = 0; i < names.length; i += BATCH) {
  const batch = names.slice(i, i + BATCH);
  await Promise.all(batch.map(async (line) => {
    const parts = line.split('\t');
    const status = parts[0][0];
    const path = parts[1];
    if (status === 'D') {
      entries.push({ path, mode: '100644', type: 'blob', sha: null });
      return;
    }
    const abs = join(root, path);
    const content = readFileSync(abs);
    const blob = await gh('POST', `/repos/${user}/${repo}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' });
    entries.push({ path, mode: treeInfo.get(path) || '100644', type: 'blob', sha: blob.sha });
    console.log(`  ${status} ${path} (${content.length}b) -> ${blob.sha.slice(0, 8)}`);
  }));
}

const tree = await gh('POST', `/repos/${user}/${repo}/git/trees`, { base_tree: baseCommit.tree.sha, tree: entries });
console.log('new tree:', tree.sha, '| matches local tree:', tree.sha === localTree);
const commit = await gh('POST', `/repos/${user}/${repo}/git/commits`, { message, tree: tree.sha, parents: [baseSha] });
console.log('new commit:', commit.sha);
const updated = await gh('PATCH', `/repos/${user}/${repo}/git/refs/heads/main`, { sha: commit.sha, force: false });
console.log('main updated ->', updated.object.sha);
console.log('DONE');
