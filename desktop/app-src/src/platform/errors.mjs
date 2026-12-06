/**
 * errors.mjs — 带 HTTP 状态码的错误构造器（平台层与路由共用）。
 *
 * http.mjs 会把 err.status 作为响应状态码，err.message 作为 {error} 的正文，
 * 因此所有用户可读错误都用这里构造，保证中文提示 + 非 2xx。
 */

export function httpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

export const badRequest = (message) => httpError(400, message);
export const notFound = (message) => httpError(404, message);
export const unavailable = (message) => httpError(503, message);
export const upstreamError = (message) => httpError(502, message);

/** 数值裁剪 + 四舍五入（避免 NaN 污染 JSON） */
export function clampNumber(value, min, max, fallback = null) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** 保留 digits 位小数 */
export function roundTo(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
