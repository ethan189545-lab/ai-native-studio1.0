/**
 * notify.mjs — 飞书 / 企业微信（微信侧）/ 通用 Webhook 通知（T7）。
 *
 * 设计：
 *   1. 明文 webhook 只落 data/collections/integrations.json，**任何读接口只返回尾部 6 位脱敏值**；
 *   2. 群自定义机器人无需 App 审批：飞书用 `msg_type=text`、企业微信用 `msgtype=text`、通用 webhook 收 JSON；
 *   3. 未配置时返回 `{ok:false,error:'未配置 ... webhook'}`，绝不抛异常；
 *   4. initNotifications() 订阅 hub.onRunEvent：run.done / run.error / approval.required 按设置推送；
 *   5. 微信个人号无官方 API —— 用「企业微信群机器人」覆盖微信侧通知（见 docs/integrations.md）。
 */
import { db } from '../db.mjs';
import { httpError } from '../platform/errors.mjs';

export const INTEGRATIONS_COLLECTION = 'integrations';
const SETTINGS_ID = 'integrations';
const SEND_TIMEOUT_MS = 10000;
const TEXT_LIMIT = 1800;

export const KINDS = ['feishu', 'wecom', 'generic', 'pushplus', 'serverchan'];

const KIND_LABELS = {
  feishu: '飞书',
  wecom: '企业微信',
  generic: '通用 webhook',
  pushplus: 'PushPlus（个人微信）',
  serverchan: 'Server酱（个人微信）',
};

const KIND_FIELDS = {
  feishu: 'feishuWebhook',
  wecom: 'wecomWebhook',
  generic: 'genericWebhook',
  pushplus: 'pushplusToken',
  serverchan: 'serverchanKey',
};

/** URL 型渠道 / Token 型渠道 */
const URL_KINDS = ['feishu', 'wecom', 'generic'];
const TOKEN_KINDS = ['pushplus', 'serverchan'];

const DEFAULT_NOTIFY_ON = { runDone: true, approval: true, error: true };

export function kindLabel(kind) {
  return KIND_LABELS[kind] || String(kind || '');
}

function settingsCollection() {
  return db.collection(INTEGRATIONS_COLLECTION);
}

/** 读取原始设置（含明文 webhook，仅服务端内部使用，禁止直接返回给客户端） */
function readRawSettings() {
  const col = settingsCollection();
  let doc = col.get(SETTINGS_ID);
  if (!doc) {
    doc = col.insert({
      id: SETTINGS_ID,
      feishuWebhook: '',
      wecomWebhook: '',
      genericWebhook: '',
      pushplusToken: '',
      serverchanKey: '',
      enabled: true,
      notifyOn: { ...DEFAULT_NOTIFY_ON },
      updatedAt: null,
    });
  }
  return {
    id: SETTINGS_ID,
    feishuWebhook: String(doc.feishuWebhook || ''),
    wecomWebhook: String(doc.wecomWebhook || ''),
    genericWebhook: String(doc.genericWebhook || ''),
    pushplusToken: String(doc.pushplusToken || ''),
    serverchanKey: String(doc.serverchanKey || ''),
    enabled: doc.enabled !== false,
    notifyOn: { ...DEFAULT_NOTIFY_ON, ...(doc.notifyOn || {}) },
    updatedAt: doc.updatedAt || null,
  };
}

/** webhook 脱敏：仅保留尾部 6 位 */
export function maskWebhook(url) {
  const value = String(url ?? '').trim();
  if (!value) return '';
  const tail = value.slice(-6);
  return `••••••${tail}`;
}

/** 对外安全设置（webhook 已脱敏） */
export function getIntegrationSettings() {
  const raw = readRawSettings();
  return {
    feishuWebhook: maskWebhook(raw.feishuWebhook),
    wecomWebhook: maskWebhook(raw.wecomWebhook),
    genericWebhook: maskWebhook(raw.genericWebhook),
    pushplusToken: maskWebhook(raw.pushplusToken),
    serverchanKey: maskWebhook(raw.serverchanKey),
    enabled: raw.enabled,
    notifyOn: { ...raw.notifyOn },
    updatedAt: raw.updatedAt,
  };
}

/** 各渠道是否已配置（不含任何明文） */
export function getChannelStatus() {
  const raw = readRawSettings();
  return {
    feishu: { configured: Boolean(raw.feishuWebhook), label: KIND_LABELS.feishu, enabled: raw.enabled },
    wecom: { configured: Boolean(raw.wecomWebhook), label: KIND_LABELS.wecom, enabled: raw.enabled },
    generic: { configured: Boolean(raw.genericWebhook), label: KIND_LABELS.generic, enabled: raw.enabled },
    pushplus: { configured: Boolean(raw.pushplusToken), label: KIND_LABELS.pushplus, enabled: raw.enabled },
    serverchan: { configured: Boolean(raw.serverchanKey), label: KIND_LABELS.serverchan, enabled: raw.enabled },
  };
}

export function isConfigured(kind) {
  return Boolean(readRawSettings()[KIND_FIELDS[kind]]);
}

function isValidWebhook(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (!url.hostname) return false;
    if (/[\s\r\n]/.test(value)) return false;
    return value.length <= 2048;
  } catch {
    return false;
  }
}

/** Token 型渠道校验：PushPlus token / Server酱 SendKey */
function isValidToken(value) {
  if (!value || /[\s\r\n]/.test(value)) return false;
  if (value.length < 8 || value.length > 200) return false;
  return /^[A-Za-z0-9._-]+$/.test(value);
}

function normalizeNotifyOn(patch = {}, current = DEFAULT_NOTIFY_ON) {
  const next = { ...DEFAULT_NOTIFY_ON, ...current };
  for (const key of Object.keys(DEFAULT_NOTIFY_ON)) {
    if (patch[key] !== undefined) next[key] = Boolean(patch[key]);
  }
  return next;
}

/**
 * 更新集成设置。webhook 明文只写本地集合；返回脱敏后的设置。
 * @param {{feishuWebhook?:string,wecomWebhook?:string,genericWebhook?:string,enabled?:boolean,notifyOn?:object}} patch
 */
export function updateIntegrationSettings(patch = {}) {
  const current = readRawSettings();
  const next = { ...current };

  for (const kind of KINDS) {
    const field = KIND_FIELDS[kind];
    if (patch[field] === undefined) continue;
    const value = String(patch[field] ?? '').trim();
    const isUrlKind = URL_KINDS.includes(kind);
    if (value && isUrlKind && !isValidWebhook(value)) {
      throw httpError(400, `${KIND_LABELS[kind]} Webhook 地址不合法（需 http/https 完整 URL，无空格）`);
    }
    if (value && !isUrlKind && !isValidToken(value)) {
      throw httpError(400, `${KIND_LABELS[kind]} Token/Key 不合法（仅字母数字 . _ -，长度 8~200）`);
    }
    next[field] = value;
  }
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.notifyOn !== undefined && patch.notifyOn !== null) {
    if (typeof patch.notifyOn !== 'object') throw httpError(400, 'notifyOn 必须是对象');
    next.notifyOn = normalizeNotifyOn(patch.notifyOn, current.notifyOn);
  }
  next.updatedAt = new Date().toISOString();

  const col = settingsCollection();
  col.update(SETTINGS_ID, {
    feishuWebhook: next.feishuWebhook,
    wecomWebhook: next.wecomWebhook,
    genericWebhook: next.genericWebhook,
    pushplusToken: next.pushplusToken,
    serverchanKey: next.serverchanKey,
    enabled: next.enabled,
    notifyOn: next.notifyOn,
    updatedAt: next.updatedAt,
  });
  return getIntegrationSettings();
}

function clipText(text) {
  const value = String(text ?? '');
  return value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) + '…' : value;
}

function buildPayload(kind, { title, text }) {
  const content = clipText(`${title ? `${title}\n` : ''}${text || ''}`).trim();
  if (kind === 'feishu') return { msg_type: 'text', content: { text: content } };
  if (kind === 'wecom') return { msgtype: 'text', text: { content } };
  return { title: String(title || ''), text: String(text || ''), kind: 'info', at: new Date().toISOString() };
}

async function postForm(url, params, timeoutMs = SEND_TIMEOUT_MS) {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body,
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });
  let bodyText = '';
  try {
    bodyText = (await res.text()).slice(0, 600);
  } catch {
    /* 响应体读取失败忽略 */
  }
  return { status: res.status, ok: res.ok, bodyText };
}

/** 个人微信推送：PushPlus / Server酱（Token 型渠道） */
async function sendPersonalWechat(kind, token, { title = '', text = '', timeoutMs = SEND_TIMEOUT_MS } = {}) {
  const startedAt = Date.now();
  try {
    if (kind === 'pushplus') {
      const res = await postJson('https://www.pushplus.plus/send', {
        token,
        title: title || 'AI Native Studio 通知',
        content: clipText(`${title ? `${title}\n` : ''}${text || ''}`).trim(),
        template: 'txt',
      }, timeoutMs);
      const data = parseJsonSafe(res.bodyText);
      const ok = res.ok && data && Number(data.code) === 200;
      return ok
        ? { ok: true, status: res.status, latencyMs: Date.now() - startedAt }
        : { ok: false, status: res.status, latencyMs: Date.now() - startedAt, error: `PushPlus 返回错误：${data?.msg || `HTTP ${res.status}`}` };
    }
    // Server酱（Turbo: sctapi.ftqq.com；Server酱³: <sendkey>.push.ft07.com）
    let res;
    if (String(token).startsWith('sctp')) {
      res = await postJson(`https://${token}.push.ft07.com/send`, {
        title: title || 'AI Native Studio 通知',
        desp: clipText(text || ''),
      }, timeoutMs);
    } else {
      res = await postForm(`https://sctapi.ftqq.com/${encodeURIComponent(token)}.send`, {
        title: title || 'AI Native Studio 通知',
        desp: clipText(text || ''),
      }, timeoutMs);
    }
    const data = parseJsonSafe(res.bodyText);
    const ok = res.ok && data && Number(data.code) === 0;
    return ok
      ? { ok: true, status: res.status, latencyMs: Date.now() - startedAt }
      : { ok: false, status: res.status, latencyMs: Date.now() - startedAt, error: `Server酱 返回错误：${data?.message || data?.msg || `HTTP ${res.status}`}` };
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - startedAt,
      error: timeout ? `请求超时（${timeoutMs}ms）` : `发送失败：${err?.message || err}`,
    };
  }
}

async function postJson(url, payload, timeoutMs = SEND_TIMEOUT_MS) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });
  let bodyText = '';
  try {
    bodyText = (await res.text()).slice(0, 600);
  } catch {
    /* 响应体读取失败忽略 */
  }
  return { status: res.status, ok: res.ok, bodyText };
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 判断渠道返回体是否表示成功（飞书 code=0 / 企业微信 errcode=0 / 通用 HTTP 2xx） */
function evaluateResponse(kind, res) {
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  const data = parseJsonSafe(res.bodyText);
  if (kind === 'feishu' && data && typeof data === 'object') {
    const code = data.code ?? data.StatusCode;
    if (code !== undefined && Number(code) !== 0) {
      return { ok: false, error: `飞书返回错误：${data.msg || data.StatusMessage || code}` };
    }
  }
  if (kind === 'wecom' && data && typeof data === 'object') {
    if (data.errcode !== undefined && Number(data.errcode) !== 0) {
      return { ok: false, error: `企业微信返回错误：${data.errmsg || data.errcode}` };
    }
  }
  return { ok: true };
}

/** 单渠道发送；未配置返回中文错误，不抛异常 */
export async function sendToKind(kind, { title = '', text = '', timeoutMs = SEND_TIMEOUT_MS } = {}) {
  if (!KIND_FIELDS[kind]) return { ok: false, error: `未知通知渠道：${kind}` };
  const raw = readRawSettings();
  const webhook = raw[KIND_FIELDS[kind]];
  if (!webhook) {
    return {
      ok: false,
      error: TOKEN_KINDS.includes(kind) ? `未配置${KIND_LABELS[kind]} Token/Key` : `未配置${KIND_LABELS[kind]} webhook`,
    };
  }
  if (TOKEN_KINDS.includes(kind)) {
    return sendPersonalWechat(kind, webhook, { title, text, timeoutMs });
  }
  const startedAt = Date.now();
  try {
    const payload = buildPayload(kind, { title, text });
    const res = await postJson(webhook, payload, timeoutMs);
    const verdict = evaluateResponse(kind, res);
    const latencyMs = Date.now() - startedAt;
    return verdict.ok
      ? { ok: true, status: res.status, latencyMs }
      : { ok: false, status: res.status, latencyMs, error: verdict.error };
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - startedAt,
      error: timeout ? `请求超时（${SEND_TIMEOUT_MS}ms）` : `发送失败：${err?.message || err}`,
    };
  }
}

/** 测试单个渠道（未配置 → 中文错误） */
export async function testIntegration(kind) {
  if (!KIND_FIELDS[kind]) return { ok: false, status: 0, latencyMs: 0, error: `未知通知渠道：${kind}` };
  if (!isConfigured(kind)) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      error: TOKEN_KINDS.includes(kind) ? `未配置${KIND_LABELS[kind]} Token/Key` : `未配置${KIND_LABELS[kind]} webhook`,
    };
  }
  const result = await sendToKind(kind, {
    title: 'AI Native Studio 测试通知',
    text: '如果你收到这条消息，说明机器人 Webhook 配置成功。（此消息来自公司运转台「消息集成」测试）',
  });
  return {
    ok: result.ok,
    status: result.status ?? 0,
    latencyMs: result.latencyMs ?? 0,
    ...(result.ok ? {} : { error: result.error || '发送失败' }),
  };
}

/** 并发推送到所有已配置渠道 */
export async function sendNotification({ title = '', text = '', kind = 'info' } = {}) {
  const raw = readRawSettings();
  const sent = [];
  const errors = [];
  if (!raw.enabled) {
    return { sent, errors: [{ kind: 'all', error: '通知已在设置中关闭' }] };
  }
  const configured = KINDS.filter((k) => Boolean(raw[KIND_FIELDS[k]]));
  if (!configured.length) {
    return { sent, errors: [{ kind: 'all', error: '未配置任何通知渠道（飞书 / 企业微信 / 通用 webhook / PushPlus / Server酱）' }] };
  }
  const results = await Promise.all(
    configured.map(async (channel) => {
      const result = await sendToKind(channel, { title, text, kind });
      return { channel, result };
    })
  );
  for (const { channel, result } of results) {
    if (result.ok) sent.push({ kind: channel, status: result.status, latencyMs: result.latencyMs });
    else errors.push({ kind: channel, error: result.error || '发送失败' });
  }
  return { sent, errors };
}

/* ------------------------------------------------------------------ */
/* 运行事件 → 通知                                                     */
/* ------------------------------------------------------------------ */

const STATUS_LABELS = { done: '完成', failed: '失败', cancelled: '已取消', running: '运行中' };

function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1000) return `${value}ms`;
  if (value < 60000) return `${(value / 1000).toFixed(1)}s`;
  return `${(value / 60000).toFixed(1)}min`;
}

/**
 * 纯函数：把 hub 全局运行事件转成一条通知文案。
 * @param {{type:string, runId?:string, data?:object}} event
 * @returns {{notifyKey:'runDone'|'error'|'approval', kind:'info'|'warn'|'err', title:string, text:string, runId:string}|null}
 */
export function formatRunNotification(event) {
  const type = String(event?.type || '');
  const data = event?.data || {};
  const runId = String(event?.runId || data?.runId || '');
  const shortRun = runId ? runId.slice(-8) : '未知运行';

  if (type === 'run.done') {
    const status = String(data.status || 'done');
    const duration = formatDuration(data.durationMs);
    const usage = data.usage || {};
    const cost = Number(usage.costUsd);
    const tokens = Number(usage.totalTokens);
    const lines = [`运行 ${shortRun} ${STATUS_LABELS[status] || status}${duration ? `，耗时 ${duration}` : ''}`];
    if (Number.isFinite(tokens) && tokens > 0) lines.push(`消耗 ${tokens} tokens${Number.isFinite(cost) ? `，约 $${cost.toFixed(4)}` : ''}`);
    if (data.error) lines.push(`错误：${String(data.error).slice(0, 300)}`);
    return {
      notifyKey: 'runDone',
      kind: status === 'done' ? 'info' : 'warn',
      title: `AI Native Studio · 运行${STATUS_LABELS[status] || status}`,
      text: lines.join('\n'),
      runId,
    };
  }

  if (type === 'run.error') {
    const message = String(data.message || data.error || '未知错误').slice(0, 500);
    return {
      notifyKey: 'error',
      kind: 'err',
      title: 'AI Native Studio · 运行出错',
      text: `运行 ${shortRun} 出错\n${message}`,
      runId,
    };
  }

  if (type === 'approval.required') {
    const tool = String(data.tool || '未知工具');
    const risk = String(data.risk || 'medium');
    const reason = String(data.reason || '').slice(0, 300);
    const title = String(data.title || tool);
    return {
      notifyKey: 'approval',
      kind: 'warn',
      title: 'AI Native Studio · 需要人工审批',
      text: `运行 ${shortRun} 请求审批：${title}\n工具：${tool}（风险 ${risk}）${reason ? `\n原因：${reason}` : ''}`,
      runId,
    };
  }

  return null;
}

let initialized = false;

/**
 * 订阅全局运行事件（run.done / run.error / approval.required）。
 * 未接线或未配置时静默降级，不抛异常；重复调用只初始化一次。
 */
export function initNotifications() {
  if (initialized) return { ok: true, already: true };
  initialized = true;
  try {
    // 动态 import：Lead 尚未接线 hub.onRunEvent 时优雅降级
    return import('../hub.mjs')
      .then((hub) => {
        if (typeof hub.onRunEvent !== 'function') {
          console.log('[notify] hub.onRunEvent 未就绪，通知订阅跳过（优雅降级）');
          return { ok: false, reason: 'hub.onRunEvent 未就绪' };
        }
        hub.onRunEvent((event) => {
          const payload = formatRunNotification(event);
          if (!payload) return;
          const raw = readRawSettings();
          if (!raw.enabled) return;
          if (!raw.notifyOn?.[payload.notifyKey]) return;
          // 未配置任何渠道时直接跳过，避免每次运行都走一遍网络代码
          if (!KINDS.some((kind) => raw[KIND_FIELDS[kind]])) return;
          sendNotification({ title: payload.title, text: payload.text, kind: payload.kind }).catch((err) => {
            console.warn(`[notify] 运行通知发送失败：${err?.message || err}`);
          });
        });
        console.log('[notify] 已订阅全局运行事件（run.done / run.error / approval.required）');
        return { ok: true };
      })
      .catch((err) => {
        console.log(`[notify] 通知订阅降级：${err?.message || err}`);
        return { ok: false, reason: err?.message || String(err) };
      });
  } catch (err) {
    console.log(`[notify] 通知初始化降级：${err?.message || err}`);
    return { ok: false, reason: err?.message || String(err) };
  }
}

/** 测试用：重置初始化标记 */
export function resetNotificationInit() {
  initialized = false;
}

export { DEFAULT_NOTIFY_ON };
