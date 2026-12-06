/**
 * extractor.mjs — 每轮对话结束后自动抽取长期记忆（契约 §5.8，autoMemory 开关控制）。
 *
 * 失败不抛出：记忆抽取是增强能力，不能影响主回答交付。
 */
import { config } from '../config.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { recordTrace } from '../agent/trace.mjs';
import { clampNumber, parseJsonLoose, truncate } from '../agent/util.mjs';
import { createMemory } from './index.mjs';

const VALID_SCOPES = new Set(['global', 'task', 'session']);
const VALID_KINDS = new Set(['preference', 'fact', 'decision', 'lesson']);

/**
 * 从一轮「用户目标 + 助手回答」中抽取 <=3 条值得长期记忆的信息。
 * @returns {Promise<Array>} 已保存（或去重合并）的记忆记录
 */
export async function extractMemoriesFromExchange({
  runId = null,
  sessionId = null,
  input = '',
  answer = '',
  profile = config.defaultProfile,
  settings = null,
  signal = null,
} = {}) {
  if (settings && settings.autoMemory === false) return [];
  const prompt = getActiveContent('memory.extractor');
  if (!prompt) return [];
  const startedAt = Date.now();
  try {
    const { result } = await runRoleChat({
      role: 'memory',
      profile,
      messages: [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: `用户目标：\n${truncate(input, 2500)}\n\n助手回答：\n${truncate(answer, 4500)}`,
        },
      ],
      purpose: 'memory',
      runId,
      signal,
      temperature: 0.2,
      maxTokens: 900,
      timeoutMs: 45000,
    });
    const parsed = parseJsonLoose(result.content);
    const items = Array.isArray(parsed?.memories) ? parsed.memories.slice(0, 3) : [];
    const saved = [];
    for (const item of items) {
      const content = String(item?.content || '').trim();
      if (!content || content.length < 4) continue;
      const scope = VALID_SCOPES.has(item?.scope) ? item.scope : 'session';
      const kind = VALID_KINDS.has(item?.kind) ? item.kind : 'fact';
      const importance = clampNumber(item?.importance, 1, 5, 3);
      const { memory, deduped } = createMemory({
        scope,
        content: truncate(content, 300),
        kind,
        importance,
        sessionId,
        runId,
        source: 'auto',
      });
      saved.push({ ...memory, deduped });
    }
    recordTrace({
      runId,
      kind: 'memory',
      name: 'auto_extract',
      status: 'ok',
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      meta: { count: saved.length, saved: saved.map((m) => m.id) },
    });
    return saved;
  } catch (err) {
    console.warn(`[memory] 自动抽取失败（不影响运行）: ${err.message}`);
    try {
      recordTrace({
        runId,
        kind: 'memory',
        name: 'auto_extract',
        status: 'error',
        startedAt: new Date(startedAt).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        error: truncate(err.message, 300),
      });
    } catch {
      /* ignore */
    }
    return [];
  }
}
