/**
 * verifier.mjs — 审查器（critic）：正式撰写前检查证据是否支撑结论（契约 §5.2 第 4 步）。
 *
 * 设计：失败/超时不影响主流程（返回 skipped）；发现问题时把 revisionHint 传给 composer。
 */
import { config } from '../config.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { emptyUsage, parseJsonLoose, shortError, truncate } from './util.mjs';

/**
 * @returns {Promise<{ok:boolean, confidence:number|null, issues:string[], needsRevision:boolean,
 *   revisionHint:string, skipped:boolean, usage:object, costUsd:number, route:object|null}>}
 */
export async function verifyEvidence({
  run,
  input = '',
  plan = null,
  evidence = [],
  citations = [],
  profile = config.defaultProfile,
  control = null,
  emit = null,
  settings = null,
} = {}) {
  const skippedResult = {
    ok: true,
    confidence: null,
    issues: [],
    needsRevision: false,
    revisionHint: '',
    skipped: true,
    usage: emptyUsage(),
    costUsd: 0,
    route: null,
  };
  // 没有工具结果也没有引用时无需审查（纯知识问答），节省一次模型调用
  if (!evidence.length && !citations.length) return skippedResult;
  if (control?.cancelled) return skippedResult;

  const prompt = getActiveContent('critic');
  if (!prompt) return skippedResult;

  const payload = {
    goal: truncate(input, 1500),
    plan: (plan?.steps || []).map((step) => ({
      title: step.title,
      detail: truncate(step.detail, 400),
      status: step.status,
      result: truncate(step.result || '', 600),
    })),
    evidence: (evidence || []).slice(-14).map((item) => ({
      tool: item.tool,
      ok: item.ok,
      summary: truncate(item.summary || item.preview || '', 500),
    })),
    citations: (citations || []).slice(0, 8).map((item) => ({
      id: item.id,
      title: item.title,
      snippet: truncate(item.text, 250),
    })),
  };

  try {
    const { result, route } = await runRoleChat({
      role: 'critic',
      profile,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify(payload) },
      ],
      purpose: 'critic',
      runId: run?.id || null,
      signal: control?.controller?.signal || null,
      emit,
      temperature: 0,
      maxTokens: 700,
      timeoutMs: 60000,
    });
    const parsed = parseJsonLoose(result.content) || {};
    const issues = Array.isArray(parsed.issues) ? parsed.issues.map(String).slice(0, 8) : [];
    const confidenceRaw = Number(parsed.confidence);
    return {
      ok: parsed.ok !== false,
      confidence: Number.isFinite(confidenceRaw) ? Math.min(1, Math.max(0, confidenceRaw)) : null,
      issues,
      needsRevision: Boolean(parsed.needsRevision),
      revisionHint: String(parsed.revisionHint || '').slice(0, 800),
      skipped: false,
      usage: result.usage || emptyUsage(),
      costUsd: result.costUsd || 0,
      route,
      durationMs: result.latencyMs || 0,
    };
  } catch (err) {
    console.warn(`[verifier] 审查失败，跳过（不影响运行）: ${err.message}`);
    return { ...skippedResult, error: shortError(err) };
  }
}
