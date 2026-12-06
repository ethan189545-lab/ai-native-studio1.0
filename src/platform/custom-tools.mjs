/**
 * custom-tools.mjs — 自定义扩展工具（HTTP / 命令两类）的校验、CRUD 与执行。
 *
 * 对应 CONTRACT §6：HTTP 类型用 fetch 执行（模板变量 {{arg}} 替换 url/body/headers）；
 * command 类型执行 PowerShell（高风险，仅由显式"测试"动作或经审批的 Agent 调用触发）；
 * 参数 schema 严格校验，错误全部中文可读。
 *
 * 安全边界：
 * - HTTP 只允许 http/https，超时 20s，响应截断 20KB；
 * - PowerShell 的模板变量按参数类型安全转义（字符串单引号转义、数字/布尔按字面量）；
 * - 不在日志/返回中输出任何 Key。
 */
import { execFile } from 'node:child_process';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { appendAudit } from '../audit.mjs';
import { httpError } from './errors.mjs';

const PARAM_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array']);
const TOOL_TYPES = new Set(['http', 'command']);
const RISK_LEVELS = new Set(['low', 'medium', 'high']);
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{1,40}$/;
const FETCH_TIMEOUT_MS = 20000;
const COMMAND_TIMEOUT_MS = 30000;
const MAX_BODY_CHARS = 20000;

const nowIso = () => new Date().toISOString();
const str = (v) => (typeof v === 'string' ? v : '');
const truncate = (s, n) => (String(s).length > n ? String(s).slice(0, n) : String(s));

/* ------------------------------------------------------------------ */
/* 校验                                                                */
/* ------------------------------------------------------------------ */

function normalizeParams(params) {
  if (params == null) return [];
  if (!Array.isArray(params)) throw httpError(400, 'params 必须是数组');
  if (params.length > 20) throw httpError(400, 'params 最多 20 个参数');
  const names = new Set();
  return params.map((raw, i) => {
    const p = raw || {};
    const name = str(p.name).trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(name)) {
      throw httpError(400, `第 ${i + 1} 个参数名不合法（需字母开头，仅字母/数字/下划线）`);
    }
    if (names.has(name)) throw httpError(400, `参数名重复：${name}`);
    names.add(name);
    const type = str(p.type) || 'string';
    if (!PARAM_TYPES.has(type)) {
      throw httpError(400, `参数 ${name} 的类型不支持：${type}（可选 ${[...PARAM_TYPES].join('/')}）`);
    }
    return {
      name,
      type,
      required: Boolean(p.required),
      description: truncate(str(p.description).trim(), 300),
    };
  });
}

function normalizeConfig(type, config) {
  const cfg = config && typeof config === 'object' ? config : {};
  if (type === 'http') {
    const url = str(cfg.url).trim();
    if (!url) throw httpError(400, 'HTTP 工具缺少 config.url');
    let parsed;
    try {
      parsed = new URL(url.replace(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g, 'x'));
    } catch {
      throw httpError(400, 'config.url 不是合法 URL');
    }
    if (!/^https?:$/.test(parsed.protocol)) throw httpError(400, 'config.url 仅支持 http/https');
    const method = (str(cfg.method) || 'GET').toUpperCase();
    if (!HTTP_METHODS.has(method)) throw httpError(400, `config.method 不支持：${method}`);
    const headers = {};
    if (cfg.headers != null) {
      if (typeof cfg.headers !== 'object' || Array.isArray(cfg.headers)) throw httpError(400, 'config.headers 必须是对象');
      let count = 0;
      for (const [k, v] of Object.entries(cfg.headers)) {
        if (count++ >= 30) break;
        headers[truncate(k, 120)] = truncate(String(v ?? ''), 1000);
      }
    }
    const bodyTemplate = typeof cfg.bodyTemplate === 'string' ? truncate(cfg.bodyTemplate, 20000) : '';
    return { url: truncate(url, 2000), method, headers, bodyTemplate };
  }
  // command
  const command = str(cfg.command).trim();
  if (!command) throw httpError(400, '命令工具缺少 config.command');
  return { command: truncate(command, 20000) };
}

function normalizeToolInput(body = {}, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, '请求体必须是 JSON 对象');
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = str(body.name).trim();
    if (!NAME_RE.test(name)) {
      throw httpError(400, '工具名不合法：需字母开头，2~41 位，仅字母/数字/下划线/短横线（供模型 function call 使用）');
    }
    out.name = name;
  }
  if (!partial || body.description !== undefined) {
    const description = truncate(str(body.description).trim(), 1000);
    if (!description) throw httpError(400, '工具描述不能为空');
    out.description = description;
  }
  if (!partial || body.params !== undefined) out.params = normalizeParams(body.params);
  if (!partial || body.type !== undefined) {
    const type = str(body.type) || 'http';
    if (!TOOL_TYPES.has(type)) throw httpError(400, `工具类型不支持：${type}（可选 http / command）`);
    out.type = type;
  }
  if (!partial || body.config !== undefined) {
    const type = out.type || 'http';
    out.config = normalizeConfig(type, body.config);
  }
  if (!partial || body.risk !== undefined) {
    const risk = str(body.risk) || (out.type === 'command' ? 'high' : 'medium');
    if (!RISK_LEVELS.has(risk)) throw httpError(400, `风险等级不支持：${risk}（可选 low / medium / high）`);
    out.risk = risk;
  }
  if (!partial || body.enabled !== undefined) out.enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  return out;
}

/* ------------------------------------------------------------------ */
/* CRUD                                                               */
/* ------------------------------------------------------------------ */

export function listTools() {
  return db
    .collection(COLLECTIONS.tools)
    .all()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export function getTool(id) {
  return db.collection(COLLECTIONS.tools).get(id) || null;
}

export function createTool(body) {
  const col = db.collection(COLLECTIONS.tools);
  const input = normalizeToolInput(body);
  if (col.find((t) => t.name === input.name).length) throw httpError(400, `工具名称已存在：${input.name}`);
  const doc = { id: newId('tool'), ...input, createdAt: nowIso() };
  const saved = col.insert(doc);
  appendAudit({
    actor: 'platform',
    action: 'tool.create',
    target: saved.id,
    detail: `创建自定义工具「${saved.name}」（${saved.type}，风险 ${saved.risk}）`,
    risk: saved.risk,
  });
  return saved;
}

export function updateTool(id, body) {
  const col = db.collection(COLLECTIONS.tools);
  const current = col.get(id);
  if (!current) throw httpError(404, `自定义工具不存在：${id}`);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, '请求体必须是 JSON 对象');
  const mergedInput = {
    name: body.name !== undefined ? body.name : current.name,
    description: body.description !== undefined ? body.description : current.description,
    params: body.params !== undefined ? body.params : current.params,
    type: body.type !== undefined ? body.type : current.type,
    config: body.config !== undefined ? body.config : current.config,
    risk: body.risk !== undefined ? body.risk : current.risk,
    enabled: body.enabled !== undefined ? body.enabled : current.enabled,
  };
  const normalized = normalizeToolInput(mergedInput);
  if (col.find((t) => t.name === normalized.name && t.id !== id).length) {
    throw httpError(400, `工具名称已存在：${normalized.name}`);
  }
  const saved = col.update(id, { ...normalized, updatedAt: nowIso() });
  appendAudit({
    actor: 'platform',
    action: 'tool.update',
    target: id,
    detail: `更新自定义工具「${saved.name}」（${saved.enabled ? '启用' : '停用'}）`,
    risk: saved.risk,
  });
  return saved;
}

export function deleteTool(id) {
  const col = db.collection(COLLECTIONS.tools);
  const current = col.get(id);
  if (!current) throw httpError(404, `自定义工具不存在：${id}`);
  col.remove(id);
  appendAudit({
    actor: 'platform',
    action: 'tool.delete',
    target: id,
    detail: `删除自定义工具「${current.name}」`,
    risk: 'low',
  });
  return { ok: true, id };
}

/** 供 Agent 侧读取启用工具（T1 也可直接读取 custom_tools 集合） */
export function listEnabledTools() {
  return listTools().filter((t) => t.enabled !== false);
}

/* ------------------------------------------------------------------ */
/* 参数校验 + 执行                                                     */
/* ------------------------------------------------------------------ */

function coerceArg(param, value) {
  if (value === undefined || value === null || value === '') return undefined;
  switch (param.type) {
    case 'number':
    case 'integer': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw httpError(400, `参数 ${param.name} 应为数字`);
      if (param.type === 'integer' && !Number.isInteger(n)) throw httpError(400, `参数 ${param.name} 应为整数`);
      return n;
    }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 1 || value === '1') return true;
      if (value === 'false' || value === 0 || value === '0') return false;
      throw httpError(400, `参数 ${param.name} 应为布尔值`);
    case 'object':
      if (typeof value === 'object' && !Array.isArray(value)) return value;
      throw httpError(400, `参数 ${param.name} 应为对象`);
    case 'array':
      if (Array.isArray(value)) return value;
      throw httpError(400, `参数 ${param.name} 应为数组`);
    default:
      return String(value);
  }
}

/** 按工具 params 校验并归一化入参；缺必填/类型不符抛 400 */
export function validateArgs(tool, rawArgs = {}) {
  if (rawArgs != null && (typeof rawArgs !== 'object' || Array.isArray(rawArgs))) {
    throw httpError(400, 'args 必须是 JSON 对象');
  }
  const args = rawArgs || {};
  const out = {};
  for (const param of tool.params || []) {
    const value = coerceArg(param, args[param.name]);
    if (value === undefined) {
      if (param.required) throw httpError(400, `缺少必填参数：${param.name}（${param.type}）`);
      continue;
    }
    out[param.name] = value;
  }
  return out;
}

/** 模板变量替换：mode = url | json | raw */
function substitute(template, args, mode = 'raw') {
  return String(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (whole, name) => {
    const value = args[name];
    if (value === undefined || value === null) return '';
    if (mode === 'url') return encodeURIComponent(String(value));
    if (mode === 'json') return JSON.stringify(String(value)).slice(1, -1);
    return String(value);
  });
}

/**
 * 命令模板变量替换：按参数类型做 PowerShell 安全转义，并感知引号上下文：
 * - 占位符在双引号字符串内（如 "echo: {{name}}"）→ 插入转义后的裸文本（不额外加引号）；
 * - 占位符在单引号字符串内 → 转义单引号后插入裸文本；
 * - 独立占位符 → 插入单引号包裹的字面量（字符串）或数字/布尔字面量。
 * 这样既避免注入，也符合用户对模板的直觉，不会出现多余引号。
 */
function psDoubleQuoteEscape(text) {
  return String(text).replace(/[`"$]/g, (ch) => `\`${ch}`);
}

function commandValue(value, def, { inSingle, inDouble }) {
  if (value === undefined || value === null) return '';
  if (def && (def.type === 'number' || def.type === 'integer')) {
    const n = Number(value);
    return Number.isFinite(n) ? String(n) : '0';
  }
  if (def && def.type === 'boolean') return value ? '$true' : '$false';
  const text =
    def && (def.type === 'object' || def.type === 'array') ? JSON.stringify(value) : String(value);
  if (inSingle) return text.replace(/'/g, "''");
  if (inDouble) return psDoubleQuoteEscape(text);
  return `'${text.replace(/'/g, "''")}'`;
}

function substituteCommand(template, args, params) {
  const source = String(template);
  const pattern = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let out = '';
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source))) {
    const before = source.slice(0, match.index);
    const inSingle = (before.match(/'/g) || []).length % 2 === 1;
    const inDouble = (before.match(/"/g) || []).length % 2 === 1;
    const def = (params || []).find((p) => p.name === match[1]);
    out += source.slice(lastIndex, match.index);
    out += commandValue(args[match[1]], def, { inSingle, inDouble });
    lastIndex = match.index + match[0].length;
  }
  out += source.slice(lastIndex);
  return out;
}

async function executeHttp(tool, args) {
  const cfg = tool.config || {};
  const url = substitute(cfg.url, args, 'url');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, result: null, latencyMs: 0, error: `URL 无效：${truncate(url, 200)}` };
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    return { ok: false, result: null, latencyMs: 0, error: '仅允许请求 http/https 地址' };
  }
  const method = String(cfg.method || 'GET').toUpperCase();
  const headers = { 'User-Agent': 'ai-native-studio/1.0' };
  for (const [k, v] of Object.entries(cfg.headers || {})) headers[k] = substitute(v, args, 'raw');
  let body;
  if (method !== 'GET' && method !== 'DELETE' && cfg.bodyTemplate) {
    body = substitute(cfg.bodyTemplate, args, 'json');
    if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
  }
  const startedAt = Date.now();
  try {
    const res = await fetch(url, {
      method,
      headers,
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const text = await res.text();
    const contentType = res.headers.get('content-type') || '';
    const truncated = text.length > MAX_BODY_CHARS;
    const preview = text.slice(0, MAX_BODY_CHARS);
    let parsedBody = preview;
    if (contentType.includes('json') && preview) {
      try {
        parsedBody = JSON.parse(preview);
      } catch {
        parsedBody = preview;
      }
    }
    const latencyMs = Date.now() - startedAt;
    return {
      ok: res.ok,
      result: { status: res.status, contentType, truncated, body: parsedBody },
      latencyMs,
      ...(res.ok ? {} : { error: `目标返回 HTTP ${res.status}` }),
    };
  } catch (err) {
    const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      result: null,
      latencyMs: Date.now() - startedAt,
      error: aborted ? `请求超时（${FETCH_TIMEOUT_MS}ms）` : `请求失败：${truncate(err.message, 300)}`,
    };
  }
}

function runPowerShell(command, timeoutMs) {
  return new Promise((resolve) => {
    const options = {
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    };
    try {
      // Windows PowerShell 5.1 的控制台输出默认是 OEM 代码页，中文会乱码；
      // 先强制 stdout/管道编码为 UTF-8，再执行用户命令。
      const wrapped = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`;
      const child = execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', wrapped],
        options,
        (error, stdout, stderr) => {
          const timedOut = Boolean(error && error.killed);
          const spawnFailed = Boolean(error && typeof error.code === 'string');
          resolve({
            exitCode: error ? (typeof error.code === 'number' ? error.code : -1) : 0,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
            timedOut,
            spawnError: spawnFailed ? String(error.message || '无法启动 PowerShell') : null,
          });
        },
      );
      child.stdin?.end?.();
    } catch (err) {
      resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: false, spawnError: String(err.message || err) });
    }
  });
}

async function executeCommand(tool, args) {
  const cfg = tool.config || {};
  const command = substituteCommand(cfg.command, args, tool.params);
  const startedAt = Date.now();
  const run = await runPowerShell(command, COMMAND_TIMEOUT_MS);
  const latencyMs = Date.now() - startedAt;
  if (run.spawnError) {
    return { ok: false, result: null, latencyMs, error: `无法执行 PowerShell：${truncate(run.spawnError, 300)}` };
  }
  if (run.timedOut) {
    return {
      ok: false,
      result: { exitCode: run.exitCode, stdout: truncate(run.stdout, MAX_BODY_CHARS), stderr: truncate(run.stderr, 4000) },
      latencyMs,
      error: `命令执行超时（${COMMAND_TIMEOUT_MS}ms），进程已终止`,
    };
  }
  const ok = run.exitCode === 0;
  return {
    ok,
    result: {
      exitCode: run.exitCode,
      stdout: truncate(run.stdout, MAX_BODY_CHARS),
      stderr: truncate(run.stderr, 4000),
    },
    latencyMs,
    ...(ok ? {} : { error: `命令退出码 ${run.exitCode}${run.stderr ? `：${truncate(run.stderr, 300)}` : ''}` }),
  };
}

/**
 * 执行自定义工具（不抛执行期异常，统一返回 {ok,result,latencyMs,error?}）。
 * @param {object} tool custom_tools 文档
 * @param {object} rawArgs 调用参数
 */
export async function executeTool(tool, rawArgs = {}) {
  if (!tool) throw httpError(404, '自定义工具不存在');
  if (tool.enabled === false) throw httpError(400, `自定义工具「${tool.name}」当前已停用`);
  const args = validateArgs(tool, rawArgs);
  const outcome = tool.type === 'command' ? await executeCommand(tool, args) : await executeHttp(tool, args);
  if (tool.type === 'command') {
    appendAudit({
      actor: 'platform',
      action: 'tool.execute',
      target: tool.id,
      detail: `测试执行命令工具「${tool.name}」：${outcome.ok ? '成功' : `失败（${truncate(outcome.error || '', 200)}）`}`,
      risk: 'high',
    });
  }
  return outcome;
}
