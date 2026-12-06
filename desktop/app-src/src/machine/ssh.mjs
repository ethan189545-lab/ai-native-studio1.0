/**
 * ssh.mjs — 云电脑 / 远程主机（SSH）管理（T7）。
 *
 * 设计：
 *   1. 远程主机存 data/collections/remote_hosts.json，**只存 keyPath，不存密码**；
 *   2. 一律 child_process.execFile + 参数数组调用 ssh.exe，禁止拼接 shell 命令；
 *   3. 每条命令有超时与输出上限，所有函数不抛业务异常（校验失败返回 {ok:false,error}；路由层可转 HTTP 错误）；
 *   4. 端口/主机名/用户名做白名单校验，keyPath 展开 ~ 与环境变量；
 *   5. 列表接口永不返回 keyPath 明文与任何密钥。
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, normalize, sep } from 'node:path';
import { db } from '../db.mjs';
import { newId } from '../store.mjs';
import { httpError } from '../platform/errors.mjs';

export const REMOTE_HOSTS_COLLECTION = 'remote_hosts';

const SSH_CANDIDATES = [
  process.env.ANS_SSH_PATH,
  process.platform === 'win32' ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' : '/usr/bin/ssh',
  'ssh',
].filter(Boolean);

const CONNECT_TIMEOUT_SEC = 6;
const EXEC_TIMEOUT_MS = 30000;
const TEST_TIMEOUT_MS = 15000;
const MAX_OUTPUT = 20000;
const DEFAULT_KEY_PATH = join(homedir(), '.ssh', 'id_ed25519');

const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251})$/;
const IPV6_RE = /^[0-9a-fA-F:]{2,45}$/;
const USER_RE = /^[a-zA-Z0-9._-]{1,64}$/;

let sshInfoCache = { at: 0, data: null };

function hostsCollection() {
  return db.collection(REMOTE_HOSTS_COLLECTION);
}

function clampOutput(text) {
  const value = String(text ?? '');
  return value.length > MAX_OUTPUT ? value.slice(0, MAX_OUTPUT) + `\n…（输出已截断，共 ${value.length} 字符）` : value;
}

function round1(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

/** 展开 ~ / %USERPROFILE% / $HOME，返回绝对路径 */
export function expandKeyPath(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
    value = join(homedir(), value.slice(1).replace(/^[/\\]/, ''));
  }
  value = value.replace(/%USERPROFILE%/gi, homedir()).replace(/%HOME%/gi, homedir());
  return normalize(value);
}

/** 路径脱敏：保留盘符/根与最后一段文件名，隐藏中间目录 */
export function maskPath(raw) {
  const value = String(raw ?? '');
  if (!value) return '';
  const parts = value.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return parts.length ? `•••${sep}${parts[parts.length - 1]}` : '•••';
  const head = /^[a-zA-Z]:$/.test(parts[0]) ? `${parts[0]}${sep}` : `${sep}`;
  return `${head}•••${sep}${parts[parts.length - 1]}`;
}

/** 探测本机 ssh.exe（缓存 5 分钟） */
export async function detectSsh({ force = false } = {}) {
  const now = Date.now();
  if (!force && sshInfoCache.data && now - sshInfoCache.at < 5 * 60 * 1000) return sshInfoCache.data;

  let info = { available: false, path: null, version: null, candidates: SSH_CANDIDATES };
  for (const candidate of SSH_CANDIDATES) {
    const isPath = isAbsolute(candidate);
    if (isPath && !existsSync(candidate)) continue;
    const result = await new Promise((resolve) => {
      try {
        execFile(candidate, ['-V'], { windowsHide: true, timeout: 6000, encoding: 'utf8' }, (err, stdout, stderr) => {
          const text = `${stdout || ''}${stderr || ''}`.trim();
          if (err && !text) {
            resolve({ ok: false, text: '', error: err.message });
            return;
          }
          resolve({ ok: /OpenSSH/i.test(text), text, error: err ? err.message : null });
        });
      } catch (err) {
        resolve({ ok: false, text: '', error: err.message });
      }
    });
    if (result.ok) {
      const match = result.text.match(/OpenSSH[^\r\n]*/i);
      info = {
        available: true,
        path: candidate,
        version: match ? match[0].trim() : result.text.trim(),
        candidates: SSH_CANDIDATES,
      };
      break;
    }
    if (result.error) info.error = result.error;
  }
  sshInfoCache = { at: now, data: info };
  return info;
}

function publicHost(doc) {
  return {
    id: doc.id,
    name: doc.name,
    host: doc.host,
    port: doc.port,
    user: doc.user,
    authType: doc.authType || 'key',
    keyPathMasked: doc.keyPath ? maskPath(doc.keyPath) : '',
    hasKeyPath: Boolean(doc.keyPath),
    keyExists: doc.keyPath ? existsSync(doc.keyPath) : false,
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    enabled: doc.enabled !== false,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
    lastTest: doc.lastTest || null,
  };
}

function findHostDoc(id) {
  const doc = hostsCollection().get(String(id || ''));
  if (!doc) throw httpError(404, `远程主机不存在：${id}`);
  return doc;
}

/** 列表（脱敏，永远不含 keyPath 明文） */
export async function listHosts() {
  const items = hostsCollection().all();
  return items
    .slice()
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .map(publicHost);
}

/** 新增远程主机；输入校验失败抛 400（中文） */
export async function addHost(input = {}) {
  const name = String(input.name ?? '').trim();
  const host = String(input.host ?? '').trim();
  const user = String(input.user ?? '').trim();
  const portRaw = input.port === undefined || input.port === null || input.port === '' ? 22 : Number(input.port);
  const keyPathInput = input.keyPath === undefined || input.keyPath === null ? '' : String(input.keyPath);

  if (!name || name.length > 60) throw httpError(400, '主机名称不能为空且不超过 60 个字符');
  if (!host) throw httpError(400, '主机地址不能为空');
  if (!HOST_RE.test(host) && !IPV6_RE.test(host)) {
    throw httpError(400, '主机地址格式不合法（仅支持域名、IPv4 或 IPv6，不允许带协议/路径/空格）');
  }
  if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) throw httpError(400, '端口必须是 1~65535 的整数');
  if (!USER_RE.test(user)) throw httpError(400, '用户名格式不合法（仅允许字母、数字、点、下划线、短横线，1~64 位）');

  let keyPath = keyPathInput.trim() ? expandKeyPath(keyPathInput) : DEFAULT_KEY_PATH;
  if (!isAbsolute(keyPath)) throw httpError(400, '私钥路径必须是绝对路径');
  if (keyPath.length > 512 || /[\r\n\0]/.test(keyPath)) throw httpError(400, '私钥路径格式不合法');

  const existing = hostsCollection().find((doc) => doc.host === host && doc.port === portRaw && doc.user === user);
  if (existing.length) throw httpError(409, `远程主机已存在：${user}@${host}:${portRaw}`);

  const tags = Array.isArray(input.tags)
    ? input.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 10)
    : [];

  const doc = hostsCollection().insert({
    id: newId('host'),
    name,
    host,
    port: portRaw,
    user,
    authType: 'key',
    keyPath,
    tags,
    enabled: input.enabled !== false,
    createdAt: new Date().toISOString(),
  });
  return publicHost(doc);
}

/** 删除远程主机 */
export async function removeHost(id) {
  const doc = findHostDoc(id);
  const removed = hostsCollection().remove(doc.id);
  return { ok: removed, id: doc.id, name: doc.name, detail: removed ? `已删除远程主机：${doc.name}` : '删除失败' };
}

function sshBaseArgs(doc) {
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    `ConnectTimeout=${CONNECT_TIMEOUT_SEC}`,
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'PreferredAuthentications=publickey',
    '-p',
    String(doc.port || 22),
  ];
  if (doc.keyPath) args.push('-i', doc.keyPath);
  return args;
}

function friendlySshError(text) {
  const raw = String(text || '');
  if (/Permission denied/i.test(raw)) return '认证失败：私钥未被目标主机接受（请确认公钥已写入远端 ~/.ssh/authorized_keys）';
  if (/Connection timed out|timed out/i.test(raw)) return '连接超时：主机不可达或防火墙拦截 22 端口';
  if (/Connection refused/i.test(raw)) return '连接被拒绝：目标端口未开放 SSH 服务';
  if (/Could not resolve hostname/i.test(raw)) return '域名解析失败：主机地址无法解析';
  if (/Host key verification failed/i.test(raw)) return '主机密钥校验失败：请在本机先手动 ssh 一次确认指纹';
  if (/No such file or directory/i.test(raw)) return '私钥文件不存在：请在主机配置中填写正确的 keyPath';
  const first = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join(' ');
  return first || '未知错误';
}

function runSsh(sshPath, args, { timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    try {
      execFile(
        sshPath,
        args,
        { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout, stderr) => {
          const exitCode = err ? (typeof err.code === 'number' ? err.code : 255) : 0;
          resolve({
            ok: !err || err.code === 0,
            exitCode,
            stdout: clampOutput(stdout || ''),
            stderr: clampOutput(stderr || ''),
            timedOut: Boolean(err?.killed),
            error: err && typeof err.code !== 'number' ? err.message : null,
            latencyMs: Date.now() - startedAt,
          });
        }
      );
    } catch (err) {
      resolve({ ok: false, exitCode: -1, stdout: '', stderr: '', error: err.message, latencyMs: Date.now() - startedAt });
    }
  });
}

/** 测试连通性：ssh echo，BatchMode 不允许交互式密码 */
export async function testHost(id) {
  const doc = findHostDoc(id);
  const ssh = await detectSsh();
  if (!ssh.available) {
    return { ok: false, detail: '本机未找到 ssh.exe（Windows 可安装 OpenSSH 客户端），无法测试远程主机', latencyMs: 0 };
  }
  const startedAt = Date.now();
  const result = await runSsh(ssh.path, [...sshBaseArgs(doc), `${doc.user}@${doc.host}`, 'echo __ANS_OK__'], {
    timeoutMs: TEST_TIMEOUT_MS,
  });
  const latencyMs = Date.now() - startedAt;
  const detail = result.ok
    ? `连接成功（${doc.user}@${doc.host}:${doc.port}，${latencyMs}ms）`
    : `连接失败：${friendlySshError(result.stderr || result.error || '')}`;
  const payload = {
    ok: result.ok,
    detail,
    latencyMs,
    exitCode: result.exitCode,
    stderr: result.ok ? '' : clampOutput(result.stderr || result.error || ''),
  };
  try {
    hostsCollection().update(doc.id, {
      lastTest: { ok: result.ok, detail, latencyMs, at: new Date().toISOString() },
    });
  } catch {
    /* 记录测试结果失败不影响返回 */
  }
  return payload;
}

/**
 * 在远程主机执行一条命令（高风险，必须经审批后调用）。
 * @returns {Promise<{ok:boolean,exitCode:number,stdout:string,stderr:string,latencyMs:number,detail?:string}>}
 */
export async function execRemote(id, command, { timeoutMs = EXEC_TIMEOUT_MS } = {}) {
  const doc = findHostDoc(id);
  const cmd = String(command ?? '');
  if (!cmd.trim()) return { ok: false, exitCode: -1, stdout: '', stderr: '', latencyMs: 0, detail: 'command 不能为空' };
  if (cmd.length > 4000) return { ok: false, exitCode: -1, stdout: '', stderr: '', latencyMs: 0, detail: 'command 过长（最多 4000 字符）' };
  if (/[\0\r\n]/.test(cmd) && cmd.includes('\0')) return { ok: false, exitCode: -1, stdout: '', stderr: '', latencyMs: 0, detail: 'command 含非法字符' };
  if (doc.enabled === false) return { ok: false, exitCode: -1, stdout: '', stderr: '', latencyMs: 0, detail: '该主机已在设置中禁用' };

  const ssh = await detectSsh();
  if (!ssh.available) {
    return { ok: false, exitCode: -1, stdout: '', stderr: '', latencyMs: 0, detail: '本机未找到 ssh.exe，无法执行远程命令' };
  }
  const startedAt = Date.now();
  const result = await runSsh(ssh.path, [...sshBaseArgs(doc), `${doc.user}@${doc.host}`, cmd], {
    timeoutMs: Math.max(5000, Math.min(120000, Number(timeoutMs) || EXEC_TIMEOUT_MS)),
  });
  return {
    ok: result.ok && !result.timedOut,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    latencyMs: Date.now() - startedAt,
    ...(result.timedOut ? { detail: '命令执行超时，SSH 连接已中断' } : {}),
    ...(result.ok ? {} : { detail: friendlySshError(result.stderr || result.error || '') }),
  };
}

/** 云电脑概览（供 /api/machine/hosts 附加信息） */
export async function getSshInfo() {
  const ssh = await detectSsh();
  const hosts = hostsCollection().all();
  return {
    ssh: {
      available: ssh.available,
      path: ssh.path,
      version: ssh.version,
      defaultKeyPath: DEFAULT_KEY_PATH,
      defaultKeyExists: existsSync(DEFAULT_KEY_PATH),
    },
    count: hosts.length,
    enabled: hosts.filter((doc) => doc.enabled !== false).length,
  };
}

export { DEFAULT_KEY_PATH, MAX_OUTPUT };
