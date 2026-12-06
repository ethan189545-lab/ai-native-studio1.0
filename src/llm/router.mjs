/**
 * router.mjs — 角色路由 + 自动降级 + llm_calls / traces 记录（契约 §5.3）。
 *
 * runRoleChat / runRoleStream：
 *   1. roleChain(role, profile) 取候选链（首选在前）
 *   2. 跳过 restricted（Claude 分组 403）与缺少 Key 的候选，记 fallback_skipped
 *   3. 429 / 5xx / 超时 / 空响应 → 自动降级到下一候选，并记录每次尝试
 *   4. 成功时发 route 事件（带 fallback 标记），返回统一结构
 *
 * 返回：{ result, route:{providerId,modelId,fallback,fallbacks}, attempts, attemptCount, role, purpose }
 */
import { config, estimateCost, getModel, getProvider, roleChain } from '../config.mjs';
import { chat, streamText, LLMError } from './client.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { recordTrace } from '../agent/trace.mjs';
import { sleep, shortError } from '../agent/util.mjs';

/* ------------------------------------------------------------------ */
/* 内部工具                                                            */
/* ------------------------------------------------------------------ */

function resolveChain(role, profile) {
  try {
    const chain = roleChain(role, profile || config.defaultProfile);
    if (!Array.isArray(chain) || !chain.length) throw new Error('候选链为空');
    return chain;
  } catch (err) {
    throw Object.assign(new Error(`角色「${role}」路由不可用：${err.message}`), {
      code: 'ROUTE_MISSING',
      role,
      status: 500,
    });
  }
}

/** 指定模型覆盖（团队子代理按总控分配模型执行时使用）：放在候选链最前 */
function applyModelOverride(chain, modelOverride) {
  if (!modelOverride?.providerId || !modelOverride?.modelId) return chain;
  const entry = getModel(modelOverride.providerId, modelOverride.modelId);
  if (!entry) return chain;
  const head = {
    providerId: modelOverride.providerId,
    modelId: modelOverride.modelId,
    provider: entry.provider,
    model: entry.model,
  };
  return [head, ...chain.filter((c) => !(c.providerId === head.providerId && c.modelId === head.modelId))];
}

/** 候选可用性检查（受限分组 / 缺 Key） */
function checkCandidate(candidate) {
  const provider = getProvider(candidate.providerId);
  if (!provider) return { ok: false, reason: `未知模型服务商 ${candidate.providerId}` };
  if (provider.restricted) {
    return { ok: false, reason: `${provider.name} 分组受限（上游返回 403），默认路由已跳过` };
  }
  if (!provider.apiKey) {
    return { ok: false, reason: `缺少 ${provider.name} 的 API Key（环境变量 ${provider.keyEnv}）` };
  }
  return { ok: true, provider };
}

function writeLlmCall(doc = {}) {
  try {
    const usage = doc.usage || {};
    const record = {
      id: newId('llm'),
      runId: doc.runId || null,
      purpose: doc.purpose || 'test',
      providerId: doc.providerId || null,
      modelId: doc.modelId || null,
      status: doc.status || 'ok',
      promptTokens: usage.promptTokens || 0,
      completionTokens: usage.completionTokens || 0,
      totalTokens: usage.totalTokens || 0,
      costUsd: Number(doc.costUsd || 0),
      latencyMs: doc.latencyMs || 0,
      attempt: doc.attempt || 1,
      error: doc.error || null,
      createdAt: new Date().toISOString(),
    };
    db.collection(COLLECTIONS.llmCalls).insert(record);
    return record;
  } catch (err) {
    console.warn(`[router] llm_calls 写入失败: ${err.message}`);
    return null;
  }
}

function writeLlmTrace({ runId, purpose, providerId, modelId, status, startedAt, durationMs, usage, costUsd, error, attempt, fallback }) {
  try {
    const startIso = new Date(startedAt).toISOString();
    const endIso = new Date(startedAt + Math.max(0, durationMs || 0)).toISOString();
    recordTrace({
      runId: runId || null,
      kind: 'llm',
      name: `${purpose}:${providerId}/${modelId}`,
      status,
      startedAt: startIso,
      endedAt: endIso,
      durationMs: Math.max(0, durationMs || 0),
      providerId,
      modelId,
      usage: usage || null,
      costUsd: costUsd || 0,
      error: error || null,
      meta: { purpose, attempt, fallback: Boolean(fallback) },
    });
  } catch {
    /* trace 失败不影响主流程 */
  }
}

function emitRouteEvent(emit, payload) {
  if (typeof emit !== 'function') return;
  try {
    emit('route', payload);
  } catch (err) {
    console.warn(`[router] route 事件发送失败: ${err.message}`);
  }
}

function abortError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  return Object.assign(new Error('运行已取消'), { code: 'CANCELLED', name: 'RunCancelledError' });
}

function emptyUsage() {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 };
}

function describeRetryable(err) {
  const status = err?.status;
  return Boolean(err?.retryable || status === 429 || (status >= 500 && status < 600) || err?.name === 'TimeoutError');
}

function buildUnavailableError(role, fallbacks, lastError) {
  const reasons = fallbacks
    .slice(-4)
    .map((f) => `${f.providerId || '?'}:${f.modelId || '?'} — ${f.reason || f.error || '不可用'}`)
    .join('；');
  const detail = lastError ? shortError(lastError) : reasons || '候选模型全部不可用';
  return Object.assign(new Error(`所有候选模型均不可用（角色 ${role}）：${detail}`), {
    code: 'ROUTE_EXHAUSTED',
    role,
    fallbacks,
    status: 502,
  });
}

/* ------------------------------------------------------------------ */
/* 非流式：runRoleChat                                                 */
/* ------------------------------------------------------------------ */

/**
 * @param {{
 *   role:string, profile?:string, messages:Array, tools?:Array|null, toolChoice?:string,
 *   purpose?:string, runId?:string|null, signal?:AbortSignal|null, emit?:Function|null,
 *   temperature?:number, maxTokens?:number, timeoutMs?:number, exclude?:Array
 * }} opts
 */
export async function runRoleChat(opts = {}) {
  const {
    role,
    profile = config.defaultProfile,
    messages,
    tools = null,
    toolChoice = 'auto',
    purpose = 'execute',
    runId = null,
    signal = null,
    emit = null,
    temperature = undefined,
    maxTokens = 4096,
    timeoutMs = 120000,
    exclude = [],
    modelOverride = null,
  } = opts;

  if (!role) throw Object.assign(new Error('runRoleChat 缺少 role'), { code: 'BAD_ROLE', status: 500 });
  if (!Array.isArray(messages) || !messages.length) {
    throw Object.assign(new Error('runRoleChat 缺少 messages'), { code: 'BAD_MESSAGES', status: 500 });
  }

  const chain = applyModelOverride(resolveChain(role, profile), modelOverride);
  const excluded = new Set((exclude || []).map((x) => (typeof x === 'string' ? x : `${x.providerId}:${x.modelId}`)));
  const candidates = chain.filter((c) => !excluded.has(`${c.providerId}:${c.modelId}`));
  if (!candidates.length) {
    throw Object.assign(new Error(`角色「${role}」没有可用候选（全部被排除）`), { code: 'ROUTE_EXHAUSTED', status: 502 });
  }

  const fallbacks = [];
  const attempts = [];
  let lastError = null;
  let attemptNo = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const availability = checkCandidate(candidate);
    if (!availability.ok) {
      fallbacks.push({ providerId: candidate.providerId, modelId: candidate.modelId, reason: availability.reason });
      writeLlmCall({
        runId,
        purpose,
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        status: 'fallback_skipped',
        error: availability.reason,
        attempt: attemptNo + 1,
      });
      continue;
    }

    const maxTries = i === candidates.length - 1 ? 2 : 1;
    for (let t = 0; t < maxTries; t += 1) {
      if (signal?.aborted) throw abortError(signal);
      attemptNo += 1;
      const startedAt = Date.now();
      try {
        const result = await chat({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          messages,
          tools: tools && tools.length ? tools : undefined,
          toolChoice,
          temperature,
          maxTokens,
          timeoutMs,
          signal,
        });
        const usage = result.usage || emptyUsage();
        const costUsd = estimateCost(candidate.providerId, candidate.modelId, usage);
        if (!String(result.content || '').trim() && !(result.toolCalls && result.toolCalls.length)) {
          throw new LLMError('模型返回空内容', {
            providerId: candidate.providerId,
            modelId: candidate.modelId,
            retryable: true,
          });
        }
        const latencyMs = result.latencyMs ?? Date.now() - startedAt;
        writeLlmCall({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'ok',
          usage,
          costUsd,
          latencyMs,
          attempt: attemptNo,
        });
        writeLlmTrace({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'ok',
          startedAt,
          durationMs: latencyMs,
          usage,
          costUsd,
          attempt: attemptNo,
          fallback: attemptNo > 1,
        });
        result.costUsd = costUsd;
        attempts.push({ providerId: candidate.providerId, modelId: candidate.modelId, status: 'ok' });
        const fallback = attemptNo > 1;
        const route = {
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          fallback,
          fallbacks: fallbacks.slice(),
          attempts: attemptNo,
        };
        emitRouteEvent(emit, {
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          fallback,
          reason: fallback && lastError ? `主选失败，已自动降级：${shortError(lastError, 140)}` : undefined,
        });
        return { result, route, attempts, attemptCount: attemptNo, role, purpose };
      } catch (err) {
        if (signal?.aborted) throw abortError(signal);
        lastError = err;
        const latencyMs = Date.now() - startedAt;
        writeLlmCall({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          latencyMs,
          attempt: attemptNo,
          error: shortError(err),
        });
        writeLlmTrace({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          startedAt,
          durationMs: latencyMs,
          error: shortError(err),
          attempt: attemptNo,
          fallback: attemptNo > 1,
        });
        fallbacks.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          error: shortError(err),
          status: err?.status || null,
        });
        attempts.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          error: shortError(err),
        });
        if (t + 1 < maxTries && describeRetryable(err)) {
          await sleep(900 + Math.floor(Math.random() * 400), signal);
          continue;
        }
        break;
      }
    }
  }

  throw buildUnavailableError(role, fallbacks, lastError);
}

/* ------------------------------------------------------------------ */
/* 流式：runRoleStream                                                 */
/* ------------------------------------------------------------------ */

/**
 * 流式角色调用：文本增量通过 onDelta 回调（由 composer 转成 message.delta 事件）。
 * 若在发出任何内容前失败，会自动降级到下一候选；已发出内容后失败则抛 STREAM_PARTIAL（带已生成部分）。
 */
export async function runRoleStream(opts = {}) {
  const {
    role,
    profile = config.defaultProfile,
    messages,
    purpose = 'compose',
    runId = null,
    signal = null,
    emit = null,
    onDelta = null,
    onReasoning = null,
    temperature = undefined,
    maxTokens = 4096,
    timeoutMs = 180000,
    exclude = [],
    modelOverride = null,
  } = opts;

  if (!role) throw Object.assign(new Error('runRoleStream 缺少 role'), { code: 'BAD_ROLE', status: 500 });
  if (!Array.isArray(messages) || !messages.length) {
    throw Object.assign(new Error('runRoleStream 缺少 messages'), { code: 'BAD_MESSAGES', status: 500 });
  }

  const chain = applyModelOverride(resolveChain(role, profile), modelOverride);
  const excluded = new Set((exclude || []).map((x) => (typeof x === 'string' ? x : `${x.providerId}:${x.modelId}`)));
  const candidates = chain.filter((c) => !excluded.has(`${c.providerId}:${c.modelId}`));
  if (!candidates.length) {
    throw Object.assign(new Error(`角色「${role}」没有可用候选（全部被排除）`), { code: 'ROUTE_EXHAUSTED', status: 502 });
  }

  const fallbacks = [];
  const attempts = [];
  let lastError = null;
  let attemptNo = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const availability = checkCandidate(candidate);
    if (!availability.ok) {
      fallbacks.push({ providerId: candidate.providerId, modelId: candidate.modelId, reason: availability.reason });
      writeLlmCall({
        runId,
        purpose,
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        status: 'fallback_skipped',
        error: availability.reason,
        attempt: attemptNo + 1,
      });
      continue;
    }

    const maxTries = i === candidates.length - 1 ? 2 : 1;
    for (let t = 0; t < maxTries; t += 1) {
      if (signal?.aborted) throw abortError(signal);
      attemptNo += 1;
      const startedAt = Date.now();
      let contentText = '';
      let gotContent = false;
      try {
        const result = await streamText({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          messages,
          temperature,
          maxTokens,
          timeoutMs,
          signal,
          onDelta: (delta, chunk, meta) => {
            if (meta && meta.reasoning) {
              if (typeof onReasoning === 'function') {
                try {
                  onReasoning(delta);
                } catch {
                  /* 回调异常不影响流 */
                }
              }
              return;
            }
            gotContent = true;
            contentText += delta;
            if (typeof onDelta === 'function') {
              try {
                onDelta(delta);
              } catch {
                /* 回调异常不影响流 */
              }
            }
          },
        });
        if (!String(result.content || '').trim() && !gotContent) {
          throw new LLMError('模型返回空内容', {
            providerId: candidate.providerId,
            modelId: candidate.modelId,
            retryable: true,
          });
        }
        const usage = result.usage || emptyUsage();
        const costUsd = estimateCost(candidate.providerId, candidate.modelId, usage);
        const latencyMs = result.latencyMs ?? Date.now() - startedAt;
        writeLlmCall({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'ok',
          usage,
          costUsd,
          latencyMs,
          attempt: attemptNo,
        });
        writeLlmTrace({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'ok',
          startedAt,
          durationMs: latencyMs,
          usage,
          costUsd,
          attempt: attemptNo,
          fallback: attemptNo > 1,
        });
        result.costUsd = costUsd;
        attempts.push({ providerId: candidate.providerId, modelId: candidate.modelId, status: 'ok' });
        const fallback = attemptNo > 1;
        const route = {
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          fallback,
          fallbacks: fallbacks.slice(),
          attempts: attemptNo,
        };
        emitRouteEvent(emit, {
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          fallback,
          reason: fallback && lastError ? `主选失败，已自动降级：${shortError(lastError, 140)}` : undefined,
        });
        return { result, route, attempts, attemptCount: attemptNo, role, purpose };
      } catch (err) {
        if (signal?.aborted) throw abortError(signal);
        lastError = err;
        const latencyMs = Date.now() - startedAt;
        writeLlmCall({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          latencyMs,
          attempt: attemptNo,
          error: shortError(err),
        });
        writeLlmTrace({
          runId,
          purpose,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          startedAt,
          durationMs: latencyMs,
          error: shortError(err),
          attempt: attemptNo,
          fallback: attemptNo > 1,
        });
        fallbacks.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          error: shortError(err),
          status: err?.status || null,
        });
        attempts.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'error',
          error: shortError(err),
        });
        if (gotContent) {
          const partial = Object.assign(new Error(`流式输出中断：${shortError(err)}`), {
            code: 'STREAM_PARTIAL',
            providerId: candidate.providerId,
            modelId: candidate.modelId,
            partialContent: contentText,
          });
          throw partial;
        }
        if (t + 1 < maxTries && describeRetryable(err)) {
          await sleep(900 + Math.floor(Math.random() * 400), signal);
          continue;
        }
        break;
      }
    }
  }

  throw buildUnavailableError(role, fallbacks, lastError);
}
