/**
 * llm/client.mjs — OpenAI 兼容的网关客户端（fetch 实现，零依赖）。
 *
 * 支持：chat completions、SSE 流式文本、工具调用、图像生成、模型列表。
 * 不负责重试/降级（由 router.mjs 负责）。
 */
import { getProvider } from '../config.mjs';

export class LLMError extends Error {
  constructor(message, { status, providerId, modelId, retryable = false, body = null } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.providerId = providerId;
    this.modelId = modelId;
    this.retryable = retryable;
    this.body = body;
  }
}

export function normalizeUsage(usage) {
  if (!usage) return { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 };
  const promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0;
  const completionTokens = usage.completion_tokens ?? usage.output_tokens ?? 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: usage.total_tokens ?? promptTokens + completionTokens,
    cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ?? 0,
  };
}

function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return [];
  return toolCalls.map((tc, i) => ({
    id: tc.id || `call_${i}`,
    type: 'function',
    name: tc.function?.name || tc.name || '',
    arguments: tc.function?.arguments ?? tc.arguments ?? '{}',
  }));
}

function headersFor(provider, extra = {}) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${provider.apiKey}`,
    'User-Agent': 'ai-native-studio/1.0',
    ...extra,
  };
}

function assertProvider(providerId) {
  const provider = getProvider(providerId);
  if (!provider) throw new LLMError(`未知模型服务商: ${providerId}`, { providerId, retryable: false });
  if (!provider.apiKey) {
    throw new LLMError(`缺少 ${provider.name} 的 API Key（环境变量 ${provider.keyEnv}）`, { providerId, retryable: false });
  }
  return provider;
}

function timeoutSignal(ms, external) {
  const t = AbortSignal.timeout(ms);
  return external ? AbortSignal.any([external, t]) : t;
}

/**
 * 非流式 chat completions。
 * @returns {Promise<{content:string, reasoning:string|null, toolCalls:Array, finishReason:string|null, usage:object, latencyMs:number, providerId:string, modelId:string}>}
 */
export async function chat({
  providerId,
  modelId,
  messages,
  tools,
  toolChoice = 'auto',
  temperature,
  maxTokens = 4096,
  timeoutMs = 120000,
  signal,
  extraHeaders,
  extraBody,
}) {
  const provider = assertProvider(providerId);
  const body = { model: modelId, messages, max_tokens: maxTokens };
  if (temperature !== undefined && temperature !== null) body.temperature = temperature;
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = toolChoice;
  }
  if (extraBody) Object.assign(body, extraBody);

  const startedAt = Date.now();
  let res;
  try {
    res = await fetch(`${provider.baseURL}/chat/completions`, {
      method: 'POST',
      headers: headersFor(provider, extraHeaders),
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs, signal),
    });
  } catch (err) {
    const aborted = err.name === 'AbortError' || err.name === 'TimeoutError';
    throw new LLMError(aborted ? `请求超时（${timeoutMs}ms）` : `网络错误: ${err.message}`, {
      providerId,
      modelId,
      retryable: !aborted,
    });
  }
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LLMError(`HTTP ${res.status}: ${text.slice(0, 400)}`, {
      status: res.status,
      providerId,
      modelId,
      retryable: res.status === 429 || res.status >= 500 || res.status === 502,
      body: text,
    });
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new LLMError('上游返回了非法 JSON', { providerId, modelId, retryable: true });
  }
  const choice = json.choices?.[0];
  const message = choice?.message || {};
  let content = message.content;
  if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p.text || '')).join('');
  return {
    providerId,
    modelId,
    model: json.model || modelId,
    content: content || '',
    reasoning: message.reasoning_content || message.reasoning || null,
    toolCalls: normalizeToolCalls(message.tool_calls),
    finishReason: choice?.finish_reason || null,
    usage: normalizeUsage(json.usage),
    latencyMs,
  };
}

/**
 * 流式文本：对每个 delta 调用 onDelta；返回完整文本与 usage。
 */
export async function streamText({
  providerId,
  modelId,
  messages,
  temperature,
  maxTokens = 4096,
  timeoutMs = 180000,
  signal,
  onDelta,
  extraHeaders,
  extraBody,
}) {
  const provider = assertProvider(providerId);
  const body = { model: modelId, messages, max_tokens: maxTokens, stream: true };
  if (temperature !== undefined && temperature !== null) body.temperature = temperature;
  if (extraBody) Object.assign(body, extraBody);

  const startedAt = Date.now();
  let res;
  try {
    res = await fetch(`${provider.baseURL}/chat/completions`, {
      method: 'POST',
      headers: headersFor(provider, extraHeaders),
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs, signal),
    });
  } catch (err) {
    const aborted = err.name === 'AbortError' || err.name === 'TimeoutError';
    throw new LLMError(aborted ? `流式请求超时（${timeoutMs}ms）` : `网络错误: ${err.message}`, {
      providerId,
      modelId,
      retryable: !aborted,
    });
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LLMError(`HTTP ${res.status}: ${text.slice(0, 400)}`, {
      status: res.status,
      providerId,
      modelId,
      retryable: res.status === 429 || res.status >= 500,
      body: text,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let usage = normalizeUsage(null);
  let done = false;

  while (!done) {
    const { done: streamDone, value } = await reader.read();
    if (streamDone) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        done = true;
        break;
      }
      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.usage) usage = normalizeUsage(chunk.usage);
      const choice = chunk.choices?.[0];
      const delta = choice?.delta?.content;
      if (typeof delta === 'string' && delta) {
        content += delta;
        try {
          onDelta?.(delta, chunk);
        } catch {
          /* 客户端回调异常不影响流 */
        }
      }
      const reasoning = choice?.delta?.reasoning_content;
      if (reasoning) {
        try {
          onDelta?.(reasoning, chunk, { reasoning: true });
        } catch {
          /* ignore */
        }
      }
      if (choice?.finish_reason) {
        /* 继续读完以获取 usage */
      }
    }
  }
  try {
    await reader.cancel();
  } catch {
    /* ignore */
  }
  return {
    providerId,
    modelId,
    model: modelId,
    content,
    usage,
    latencyMs: Date.now() - startedAt,
  };
}

/** GET /models */
export async function listModels(providerId, { timeoutMs = 20000 } = {}) {
  const provider = assertProvider(providerId);
  const startedAt = Date.now();
  let res;
  try {
    res = await fetch(`${provider.baseURL}/models`, {
      headers: headersFor(provider),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new LLMError(`网络错误: ${err.message}`, { providerId, retryable: true });
  }
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LLMError(`HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status, providerId });
  }
  const json = await res.json().catch(() => ({}));
  return {
    providerId,
    latencyMs,
    models: (json.data || []).map((d) => d.id).filter(Boolean),
  };
}

/** 图像生成（grok 分组） */
export async function generateImage({ providerId = 'grok', modelId, prompt, size = '1024x1024', timeoutMs = 150000 }) {
  const provider = assertProvider(providerId);
  const startedAt = Date.now();
  let res;
  try {
    res = await fetch(`${provider.baseURL}/images/generations`, {
      method: 'POST',
      headers: headersFor(provider),
      body: JSON.stringify({ model: modelId, prompt, n: 1, size }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new LLMError(`网络错误: ${err.message}`, { providerId, modelId, retryable: true });
  }
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LLMError(`HTTP ${res.status}: ${text.slice(0, 300)}`, { status: res.status, providerId, modelId });
  }
  const json = await res.json().catch(() => ({}));
  const item = json.data?.[0] || {};
  return {
    providerId,
    modelId,
    latencyMs,
    b64: item.b64_json || null,
    url: item.url || null,
    revisedPrompt: item.revised_prompt || null,
  };
}
