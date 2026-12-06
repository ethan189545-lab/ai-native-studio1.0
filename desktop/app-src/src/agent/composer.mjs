/**
 * composer.mjs — 答案撰写器（契约 §5.2 最后一步、§5.7 引用）。
 *
 * 职责：聚合目标/计划/工具结果/检索引用/团队产出 -> 流式生成最终回答（message.delta）
 *       -> 解析 ```ui 生成式 UI 与 ```meta 置信度块 -> 输出前密钥脱敏 -> 返回结构化结果。
 */
import { config, roleChain, supports } from '../config.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleStream } from '../llm/router.mjs';
import { sanitizeOutput } from './guardrails.mjs';
import { addUsage, clampNumber, emptyUsage, parseJsonLoose, truncate } from './util.mjs';

function emitSafe(emit, type, data) {
  if (typeof emit !== 'function') return;
  try {
    emit(type, data);
  } catch (err) {
    console.warn(`[composer] 事件 ${type} 发送失败: ${err.message}`);
  }
}

function roleSupportsVision(role, profile) {
  try {
    const chain = roleChain(role, profile);
    const candidate = chain.find((item) => !item.provider?.restricted);
    return candidate ? supports(candidate.providerId, candidate.modelId, 'vision') : false;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* 解析生成式 UI 与 meta                                              */
/* ------------------------------------------------------------------ */

export function parseComposerOutput(raw) {
  const text = String(raw || '');
  const blockRegex = /```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g;
  let uiMatch = null;
  let metaMatch = null;
  let match;
  while ((match = blockRegex.exec(text))) {
    const lang = String(match[1] || '').toLowerCase();
    if (lang === 'ui') uiMatch = match;
    else if (lang === 'meta') metaMatch = match;
  }

  let content = text;
  if (metaMatch) content = content.replace(metaMatch[0], '').trim();

  let ui = null;
  if (uiMatch) {
    const parsed = parseJsonLoose(uiMatch[2]);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.blocks)) {
      ui = parsed;
    }
  }

  let meta = null;
  if (metaMatch) {
    const parsed = parseJsonLoose(metaMatch[2]);
    if (parsed && typeof parsed === 'object') meta = parsed;
  }
  const confidence = meta ? clampNumber(meta.confidence, 0, 1, null) : null;
  const confidenceNote = meta && typeof meta.confidenceNote === 'string' ? meta.confidenceNote.slice(0, 300) : '';
  const nextSteps = meta && Array.isArray(meta.nextSteps) ? meta.nextSteps.map(String).slice(0, 5) : [];
  return { content: content.trim(), ui, confidence, confidenceNote, nextSteps, meta };
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

function buildCitationBlock(citations = []) {
  if (!citations.length) return '';
  return citations
    .map((item, index) => `[${index + 1}] ${item.title || '片段'}（id=${item.id}）：${truncate(item.text || '', 320)}`)
    .join('\n');
}

/**
 * 生成最终回答（流式）。
 * @returns {Promise<{content:string, ui:object|null, confidence:number, confidenceNote:string, nextSteps:Array, usage:object, costUsd:number, route:object, citations:Array}>}
 */
export async function composeAnswer({
  run,
  session = null,
  input = '',
  plan = null,
  evidence = [],
  citations = [],
  memoryText = '',
  stepSummaries = [],
  teamResult = null,
  profile = config.defaultProfile,
  control = null,
  channel = null,
  emit = null,
  settings = null,
  history = [],
  attachment = null,
  guardNote = '',
  revisionHint = '',
  modelOverride = null,
} = {}) {
  const prompt = getActiveContent('composer') || '你是答案撰写器。基于用户目标、执行计划、工具结果和检索引用撰写最终回答。';
  const startedAt = Date.now();
  const usage = emptyUsage();
  const citationBlock = buildCitationBlock(citations);

  const systemParts = [prompt];
  if (guardNote) systemParts.push(guardNote);
  if (citationBlock) {
    systemParts.push(
      `\n## 可用引用编号（只能在正文使用以下编号，不得编造其他编号）\n${citationBlock}\n引用格式：句末标注 [1][2]；编号必须与上面的列表一致。`
    );
  } else {
    systemParts.push('\n本次回答没有可用的知识库引用，因此不要使用 [n] 引用编号。');
  }
  if (revisionHint) systemParts.push(`\n## 审查器提出的修改建议（必须落实）\n${revisionHint}`);
  systemParts.push('\n请严格遵守：只使用给出的工具结果与引用，不补充无法验证的事实；最后按规范输出 ```ui 与 ```meta 代码块。');

  const stepSummariesText = (stepSummaries || [])
    .map((item) => `- ${item.title}：${truncate(item.summary || '', 600)}`)
    .join('\n');
  const evidenceText = (evidence || [])
    .slice(-16)
    .map((item) => `- [${item.tool}] ${item.ok ? '成功' : '失败'}：${truncate(item.summary || item.preview || '', 700)}`)
    .join('\n');
  const teamText = teamResult
    ? [
        `总控分析：${truncate(teamResult.analysis || '', 800)}`,
        ...(teamResult.members || []).map(
          (member) =>
            `- [${member.role}] ${member.status === 'failed' ? '失败' : '完成'}：${truncate(member.summary || '', 900)}`
        ),
        teamResult.synthesisHint ? `总控汇总建议：${truncate(teamResult.synthesisHint, 500)}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const sections = [
    `## 用户目标\n${truncate(input || run?.input || '', 2500)}`,
    plan ? `## 执行计划\n摘要：${truncate(plan.summary || '', 500)}\n复杂度：${plan.complexity || 'low'}` : '',
    stepSummariesText ? `## 各步骤结论\n${stepSummariesText}` : '',
    evidenceText ? `## 工具结果要点\n${evidenceText}` : '',
    teamText ? `## AI 团队产出\n${teamText}` : '',
    memoryText ? `## 长期记忆（可参考，勿机械复述）\n${memoryText}` : '',
    '请撰写最终回答。',
  ].filter(Boolean);

  let userContent = sections.join('\n\n');
  const files = Array.isArray(attachment?.files) ? attachment.files.slice(0, 3) : [];
  const readableFiles = files.filter((file) => file && typeof file.text === 'string' && file.text.trim());
  if (readableFiles.length) {
    userContent += `\n\n## 用户附件内容\n${readableFiles
      .map((file) => `### ${file.name}\n${truncate(file.text, 6000)}`)
      .join('\n\n')}`;
  }
  const images = Array.isArray(attachment?.images) ? attachment.images.slice(0, 4) : [];
  if (images.length) {
    if (roleSupportsVision('composer', profile)) {
      userContent = [
        { type: 'text', text: userContent },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ];
    } else {
      userContent += `\n\n【附件说明】用户上传了 ${images.length} 张图片，但当前撰写模型不支持视觉输入，图片内容无法解析。请在回答中如实说明该限制，并建议切换支持视觉的模型（如 ChatGPT / Gemini / Grok）。`;
    }
  }

  const messages = [{ role: 'system', content: systemParts.join('\n') }];
  for (const message of (history || []).slice(-8)) {
    if (!message?.content) continue;
    messages.push({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: truncate(message.content, 3000),
    });
  }
  messages.push({ role: 'user', content: userContent });

  let content = '';
  let result;
  let route;
  try {
    const streamed = await runRoleStream({
      role: 'composer',
      profile,
      messages,
      purpose: 'compose',
      runId: run?.id || null,
      signal: control?.controller?.signal || null,
      emit,
      onDelta: (delta) => {
        content += delta;
        emitSafe(emit, 'message.delta', { text: delta });
      },
      onReasoning: (text) => {
        if (settings && settings.showReasoning === false) return;
        emitSafe(emit, 'thinking.delta', { text });
      },
      temperature: 0.5,
      maxTokens: 4096,
      timeoutMs: 180000,
      modelOverride,
    });
    result = streamed.result;
    route = streamed.route;
    addUsage(usage, result.usage, result.costUsd);
    content = String(result.content || content || '');
  } catch (err) {
    // 已流式输出部分内容但上游中断：保留部分内容并如实标注，避免整次运行失败
    if (err?.code === 'STREAM_PARTIAL' && String(err.partialContent || content || '').length >= 80) {
      content = String(err.partialContent || content);
      return {
        content: `${content.trim()}\n\n> 说明：上游模型流式输出中断，以上回答可能不完整。可重试或切换模型档位。`,
        ui: null,
        confidence: 0.35,
        confidenceNote: '流式输出中断，回答可能不完整',
        nextSteps: ['重试或切换模型档位'],
        usage,
        costUsd: 0,
        route: null,
        citations,
        partial: true,
        durationMs: Date.now() - startedAt,
      };
    }
    throw err;
  }

  // 输出脱敏（密钥红线）
  const sanitized = sanitizeOutput(content);
  content = sanitized.text;
  for (const warning of sanitized.warnings) emitSafe(emit, 'guard.warning', warning);

  const parsed = parseComposerOutput(content);
  const confidence = parsed.confidence ?? (citations.length ? 0.72 : 0.58);
  const confidenceNote =
    parsed.confidenceNote ||
    (citations.length
      ? '基于知识库引用与工具结果综合生成'
      : '基于模型自身知识与对话上下文生成，未使用外部检索');

  return {
    content: parsed.content,
    ui: parsed.ui,
    confidence,
    confidenceNote,
    nextSteps: parsed.nextSteps,
    meta: parsed.meta,
    usage,
    costUsd: Number(result?.costUsd || 0),
    route,
    citations,
    durationMs: Date.now() - startedAt,
  };
}
