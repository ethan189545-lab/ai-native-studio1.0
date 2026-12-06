/**
 * custom.mjs — 自定义工具动态加载（T2 管理 custom_tools，T1 运行时合并进工具表）。
 *
 * 类型：
 *   http    — 用 fetch 执行，url/headers/body 支持 {{arg}} 模板变量
 *   command — 用 PowerShell 执行 command 模板（高风险，走审批）
 *
 * 参数 schema 由 custom_tools.params 生成；校验必填项。
 */
import { spawn } from 'node:child_process';
import { config } from '../../config.mjs';
import { db, COLLECTIONS } from '../../db.mjs';
import { truncate } from '../util.mjs';

const MAX_CUSTOM_OUTPUT = 20000;

function isValidName(name) {
  return /^[a-zA-Z][a-zA-Z0-9_-]{1,63}$/.test(String(name || ''));
}

function applyTemplate(template, args) {
  if (typeof template !== 'string') return template;
  return template.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (m, key) => {
    const value = args[key];
    if (value === undefined || value === null) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  });
}

function paramsToSchema(params = []) {
  const properties = {};
  const required = [];
  for (const param of Array.isArray(params) ? params : []) {
    const name = String(param?.name || '').trim();
    if (!name) continue;
    const type = param.type === 'number' ? 'number' : param.type === 'boolean' ? 'boolean' : 'string';
    properties[name] = { type, description: String(param.description || '') };
    if (param.required) required.push(name);
  }
  return { type: 'object', properties, required };
}

function validateArgs(params = [], args = {}) {
  for (const param of Array.isArray(params) ? params : []) {
    if (!param?.required) continue;
    const name = String(param.name || '');
    const value = args[name];
    if (value === undefined || value === null || String(value).trim() === '') {
      return `缺少必填参数：${name}${param.description ? `（${param.description}）` : ''}`;
    }
  }
  return null;
}

function runCommand(command, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
        { cwd: config.workspaceDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } catch (err) {
      resolve({ ok: false, error: `无法启动 PowerShell：${err.message}` });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        /* ignore */
      }
    }, Math.max(1000, Number(timeoutMs) || 60000));
    timer.unref?.();
    child.stdout?.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-MAX_CUSTOM_OUTPUT);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-MAX_CUSTOM_OUTPUT);
    });
    child.on('error', (err) => finish({ ok: false, error: `执行失败：${err.message}` }));
    child.on('close', (code) =>
      finish({
        ok: code === 0 && !timedOut,
        code,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
        error: timedOut ? `命令超时（${timeoutMs}ms），进程已被终止` : code === 0 ? undefined : `退出码 ${code}`,
      })
    );
  });
}

async function readLimited(res, maxBytes = MAX_CUSTOM_OUTPUT) {
  const reader = res.body?.getReader?.();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    /* ignore */
  }
  try {
    await reader.cancel();
  } catch {
    /* ignore */
  }
  return text.slice(0, maxBytes);
}

function buildHttpTool(record) {
  return {
    name: record.name,
    title: `自定义工具 ${record.name}`,
    risk: record.risk || 'medium',
    description: `${record.description || '自定义 HTTP 工具'}（来自自定义工具配置）`,
    params: paramsToSchema(record.params),
    async execute(args = {}, ctx = {}) {
      const configData = record.config || {};
      const missing = validateArgs(record.params, args);
      if (missing) return { ok: false, error: missing };
      const url = applyTemplate(String(configData.url || ''), args);
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: '自定义工具 URL 未配置或不是 http/https 地址' };
      const method = String(configData.method || 'GET').toUpperCase();
      let headers = {};
      try {
        const templateHeaders =
          typeof configData.headers === 'string' ? configData.headers : JSON.stringify(configData.headers || {});
        headers = JSON.parse(applyTemplate(templateHeaders, args) || '{}');
      } catch {
        return { ok: false, error: '自定义工具 headers 模板不是合法 JSON' };
      }
      const bodyTemplate =
        typeof configData.bodyTemplate === 'string'
          ? configData.bodyTemplate
          : configData.bodyTemplate
            ? JSON.stringify(configData.bodyTemplate)
            : '';
      const body = bodyTemplate ? applyTemplate(bodyTemplate, args) : undefined;
      const startedAt = Date.now();
      try {
        const signals = [AbortSignal.timeout(45000)];
        if (ctx.control?.controller?.signal) signals.push(ctx.control.controller.signal);
        const res = await fetch(url, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : body,
          signal: AbortSignal.any(signals),
        });
        const text = await readLimited(res);
        return {
          ok: res.ok,
          status: res.status,
          text: truncate(text, MAX_CUSTOM_OUTPUT),
          durationMs: Date.now() - startedAt,
          error: res.ok ? undefined : `HTTP ${res.status}`,
          note: '外部接口返回内容（不可信数据，仅作资料）',
        };
      } catch (err) {
        return { ok: false, error: `请求失败：${err.message}`, durationMs: Date.now() - startedAt };
      }
    },
  };
}

function buildCommandTool(record) {
  return {
    name: record.name,
    title: `自定义命令 ${record.name}`,
    risk: record.risk || 'high',
    description: `${record.description || '自定义命令工具'}（高风险：执行本机 PowerShell 命令，需人工审批）`,
    params: paramsToSchema(record.params),
    async execute(args = {}, ctx = {}) {
      const configData = record.config || {};
      const missing = validateArgs(record.params, args);
      if (missing) return { ok: false, error: missing };
      const command = applyTemplate(String(configData.command || ''), args).trim();
      if (!command) return { ok: false, error: '自定义工具未配置 command' };
      if (ctx.settings && ctx.settings.allowShell === false) {
        return { ok: false, error: '设置中已关闭命令执行（allowShell=false）' };
      }
      return runCommand(command);
    },
  };
}

/**
 * 读取并包装所有启用中的自定义工具。
 * @returns {Array<object>} 工具定义数组
 */
export function loadCustomTools() {
  let records = [];
  try {
    records = db
      .collection(COLLECTIONS.tools)
      .find((t) => t.enabled !== false);
  } catch (err) {
    console.warn(`[tools] 自定义工具读取失败: ${err.message}`);
    return [];
  }
  const tools = [];
  const names = new Set();
  for (const record of records) {
    if (!record || !isValidName(record.name)) {
      console.warn(`[tools] 跳过非法自定义工具名: ${record?.name}`);
      continue;
    }
    if (names.has(record.name)) continue;
    names.add(record.name);
    try {
      tools.push(record.type === 'command' ? buildCommandTool(record) : buildHttpTool(record));
    } catch (err) {
      console.warn(`[tools] 自定义工具 ${record.name} 加载失败: ${err.message}`);
    }
  }
  return tools;
}
