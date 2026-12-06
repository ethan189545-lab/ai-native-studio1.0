/**
 * util.mjs — T1 运行时内部通用小工具（零依赖）。
 *
 * 包含：可取消 sleep、字符串截断、宽松 JSON 解析、usage 累加、错误摘要等。
 */

export const nowIso = () => new Date().toISOString();

/** 可取消 sleep（审批/重试退避用） */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('已取消'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, ms));
    timer.unref?.();
    function onAbort() {
      cleanup();
      reject(signal.reason || new Error('已取消'));
    }
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/** 安全截断为字符串 */
export function truncate(text, max = 400) {
  let s;
  if (typeof text === 'string') s = text;
  else if (text == null) s = '';
  else {
    try {
      s = JSON.stringify(text);
    } catch {
      s = String(text);
    }
  }
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…（已截断，共 ${s.length} 字符）`;
}

/** 从任意模型文本中宽松提取 JSON（支持代码围栏、前后夹杂文字） */
export function parseJsonLoose(text) {
  if (text == null) return null;
  if (typeof text === 'object') return text;
  let s = String(text).trim();
  if (!s) return null;
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    /* 继续尝试提取平衡片段 */
  }
  const extracted = extractBalanced(s);
  if (extracted) {
    try {
      return JSON.parse(extracted);
    } catch {
      return null;
    }
  }
  return null;
}

function extractBalanced(s) {
  const start = s.search(/[[{]/);
  if (start < 0) return null;
  const open = s[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

export function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function emptyUsage() {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0, costUsd: 0 };
}

/** 累加 usage（含 costUsd），返回同一个 total 对象 */
export function addUsage(total, usage = {}, costUsd = 0) {
  const t = total || emptyUsage();
  t.promptTokens = (t.promptTokens || 0) + (usage.promptTokens || 0);
  t.completionTokens = (t.completionTokens || 0) + (usage.completionTokens || 0);
  t.totalTokens = (t.totalTokens || 0) + (usage.totalTokens || 0);
  t.cachedTokens = (t.cachedTokens || 0) + (usage.cachedTokens || 0);
  t.costUsd = Number(((t.costUsd || 0) + Number(costUsd || 0)).toFixed(6));
  return t;
}

export function usagePublic(usage = {}) {
  return {
    promptTokens: usage.promptTokens || 0,
    completionTokens: usage.completionTokens || 0,
    totalTokens: usage.totalTokens || 0,
    costUsd: Number((usage.costUsd || 0).toFixed(6)),
  };
}

export function shortError(err, max = 300) {
  return truncate(err?.message || String(err || '未知错误'), max);
}

export function safeJsonStringify(obj, fallback = '{}') {
  try {
    return JSON.stringify(obj ?? {});
  } catch {
    return fallback;
  }
}

export function uniqueBy(array, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of array || []) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** 粗略 token 估计（用于截断预算，不精确） */
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 2);
}

/** 把文本压到指定字符预算内，保留尾部（工具结果通常尾部是结论） */
export function fitBudget(text, maxChars = 6000) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  const head = s.slice(0, Math.floor(maxChars * 0.35));
  const tail = s.slice(-Math.floor(maxChars * 0.65));
  return `${head}\n…（中间内容已省略）…\n${tail}`;
}
