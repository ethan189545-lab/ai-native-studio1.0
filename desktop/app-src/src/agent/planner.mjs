/**
 * planner.mjs — 任务规划器（契约 §5.2 第 1 步）。
 *
 * 调用 roleChain('planner') 让 LLM 输出结构化计划 JSON；解析失败时退化为单步计划（不阻断任务）。
 */
import { config } from '../config.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { emptyUsage, parseJsonLoose, truncate } from './util.mjs';

const COMPLEXITIES = new Set(['low', 'medium', 'high']);

/** 宽松归一化模型输出 */
export function normalizePlan(parsed, input) {
  const raw = parsed && typeof parsed === 'object' ? parsed : {};
  const summary = String(raw.summary || '').trim() || truncate(String(input || ''), 80) || '完成用户目标';
  const complexity = COMPLEXITIES.has(raw.complexity) ? raw.complexity : 'low';

  const rawSteps = Array.isArray(raw.steps) ? raw.steps.slice(0, 6) : [];
  const steps = rawSteps.map((step, index) => ({
    id: `s${index + 1}`,
    title: String(step?.title || `步骤 ${index + 1}`).slice(0, 80),
    detail: String(step?.detail || step?.title || '').slice(0, 1200),
    tools: Array.isArray(step?.tools) ? step.tools.map(String).slice(0, 6) : [],
    status: 'pending',
  }));
  if (!steps.length) {
    steps.push({
      id: 's1',
      title: '完成用户目标',
      detail: String(input || '').slice(0, 1200),
      tools: [],
      status: 'pending',
    });
  }
  return {
    summary,
    complexity,
    needsRetrieval: Boolean(raw.needsRetrieval),
    needsTools: Boolean(raw.needsTools) || steps.some((s) => s.tools.length > 0),
    needsClarification: Boolean(raw.needsClarification),
    clarifyQuestion: String(raw.clarifyQuestion || '').slice(0, 500),
    steps,
  };
}

/**
 * 生成执行计划。
 * @returns {Promise<{plan:object, route:object, usage:object, costUsd:number}>}
 */
export async function planRun({
  run,
  input,
  sessionId = null,
  memoryText = '',
  history = [],
  profile = config.defaultProfile,
  control = null,
  emit = null,
  settings = null,
  attachmentNote = '',
  guardNote = '',
} = {}) {
  const prompt = getActiveContent('planner');
  const historyText = (history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${truncate(m.content, 600)}`)
    .join('\n');
  const parts = [`用户目标：${input}`];
  if (attachmentNote) parts.push(`附件说明：${attachmentNote}`);
  if (memoryText) parts.push(`已知长期记忆（可作为背景，不要机械复述）：\n${memoryText}`);
  if (historyText) parts.push(`最近对话：\n${historyText}`);
  const messages = [
    { role: 'system', content: `${prompt}${guardNote ? `\n\n${guardNote}` : ''}` },
    { role: 'user', content: parts.join('\n\n') },
  ];

  const { result, route } = await runRoleChat({
    role: 'planner',
    profile,
    messages,
    purpose: 'plan',
    runId: run?.id || null,
    signal: control?.controller?.signal || null,
    emit,
    temperature: 0.2,
    maxTokens: 1800,
    timeoutMs: 120000,
  });

  const parsed = parseJsonLoose(result.content);
  const plan = normalizePlan(parsed, input);
  return {
    plan,
    route,
    usage: result.usage || emptyUsage(),
    costUsd: result.costUsd || 0,
  };
}
