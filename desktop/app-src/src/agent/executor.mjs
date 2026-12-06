/**
 * executor.mjs — 步骤执行器：LLM + 工具调用循环（契约 §5.2 第 3 步、§5.4）。
 *
 * 核心职责：
 *   1. 为当前计划步骤构造上下文（目标/计划/已完成结论/记忆/检索证据）
 *   2. 以 OpenAI function calling 协议与模型循环交互（最多 config.maxToolRounds 轮）
 *   3. 工具调用统一走 executeToolCall：风险判断 -> 审批 -> 执行 -> tool_calls/traces 落库 -> SSE 事件
 *   4. 模型不支持 tools 时优雅降级为纯文本（不报错）
 */
import { config, roleChain, supports } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { requestApproval } from './approvals.mjs';
import { recordTrace } from './trace.mjs';
import { throwIfAborted } from './run-state.mjs';
import { scanExternalContent } from './guardrails.mjs';
import { findTool, toOpenAITools, toolNeedsApproval, toolRisk, toolTitle } from './tools/index.mjs';
import { addUsage, emptyUsage, fitBudget, parseJsonLoose, shortError, truncate } from './util.mjs';

const MODEL_TOOL_RESULT_LIMIT = 8000;
const TOOL_PREVIEW_LIMIT = 600;

/* ------------------------------------------------------------------ */
/* 辅助                                                                */
/* ------------------------------------------------------------------ */

function emitSafe(emit, type, data) {
  if (typeof emit !== 'function') return;
  try {
    emit(type, data);
  } catch (err) {
    console.warn(`[executor] 事件 ${type} 发送失败: ${err.message}`);
  }
}

function roleSupportsTools(role, profile) {
  try {
    const chain = roleChain(role, profile);
    for (const candidate of chain) {
      if (candidate.provider?.restricted) continue;
      if (supports(candidate.providerId, candidate.modelId, 'tools')) return true;
    }
    return false;
  } catch {
    return false;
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

/** 附件说明：图片已作为视觉输入提供，避免模型去磁盘查找附件文件 */
function buildAttachmentText(attachment) {
  if (!attachment) return '';
  const parts = [];
  if (Array.isArray(attachment.images) && attachment.images.length) {
    parts.push(
      `用户上传了 ${attachment.images.length} 张图片，图片已作为视觉输入直接提供给你（若当前模型支持视觉）。不要尝试在工作区或磁盘上查找这些图片文件。`
    );
  }
  const files = Array.isArray(attachment.files) ? attachment.files : [];
  for (const file of files.filter((item) => item && typeof item.text === 'string' && item.text.trim()).slice(0, 3)) {
    parts.push(`### 附件文件：${file.name}\n${truncate(file.text, 6000)}`);
  }
  const unreadable = files.filter((item) => !item || !item.text).map((item) => item?.name || '未命名文件');
  if (unreadable.length) parts.push(`附件文件（二进制或过大，未能解析）：${unreadable.join('、')}`);
  return parts.length ? `## 用户附件\n${parts.join('\n\n')}` : '';
}

/** 工具执行结果 -> 给模型看的一句话摘要 */
export function summarizeToolResult(name, result) {
  if (!result || typeof result !== 'object') return truncate(String(result ?? ''), 200);
  if (result.ok === false) return `失败：${result.error || result.reason || '未知错误'}`;
  switch (name) {
    case 'knowledge_search': {
      const titles = (result.results || []).map((r) => r.title).filter(Boolean).slice(0, 3);
      return `命中 ${result.count ?? (result.results || []).length} 个知识库片段${titles.length ? `：${titles.join(' / ')}` : ''}`;
    }
    case 'read_file':
      return `已读取 ${result.path}（${result.content ? result.content.length : 0} 字符${result.truncated ? '，已截断' : ''}）`;
    case 'list_dir':
      return `目录 ${result.path} 共 ${result.count ?? 0} 项`;
    case 'write_file':
      return `已写入 ${result.path}（${result.bytes} 字节${result.backupPath ? '，原文件已备份' : ''}）`;
    case 'run_command': {
      const out = String(result.stdout || '')
        .replace(/\s+/g, ' ')
        .trim();
      return `退出码 ${result.code ?? '未知'}${out ? `，输出：${truncate(out, 160)}` : ''}${result.stderr ? `，stderr：${truncate(String(result.stderr).replace(/\s+/g, ' '), 80)}` : ''}`;
    }
    case 'http_fetch':
      return `HTTP ${result.status ?? '未知'}，返回 ${result.text ? result.text.length : 0} 字符`;
    case 'generate_image':
      return `已生成图片：${result.url}`;
    case 'memory_save':
      return `已保存长期记忆（${result.deduped ? '与已有记忆合并' : '新增'}）`;
    case 'spawn_agent':
      return `子代理完成：${truncate(result.summary || result.error || '', 200)}`;
    case 'phone_devices':
      return `ADB ${result.adbAvailable ? '可用' : '不可用'}，在线设备 ${(result.devices || []).length} 台`;
    case 'phone_screenshot':
      return `已截图：${result.url}`;
    default:
      if (result.detail) return String(result.detail);
      if (result.url) return `完成，结果 URL：${result.url}`;
      return truncate(JSON.stringify(result), 200);
  }
}

function parseToolArgs(rawArguments) {
  if (rawArguments == null || rawArguments === '') return {};
  if (typeof rawArguments === 'object') return rawArguments;
  const text = String(rawArguments).trim();
  if (!text) return {};
  const parsed = parseJsonLoose(text);
  return parsed && typeof parsed === 'object' ? parsed : null;
}

function buildExternalText(result) {
  const chunks = [];
  if (typeof result?.text === 'string') chunks.push(result.text);
  if (typeof result?.stdout === 'string') chunks.push(result.stdout);
  if (typeof result?.content === 'string') chunks.push(result.content);
  if (Array.isArray(result?.results)) {
    for (const item of result.results.slice(0, 8)) {
      if (typeof item?.text === 'string') chunks.push(item.text);
      if (typeof item?.title === 'string') chunks.push(item.title);
    }
  }
  if (typeof result?.summary === 'string') chunks.push(result.summary);
  return chunks.filter(Boolean).join('\n').slice(0, 20000);
}

/* ------------------------------------------------------------------ */
/* 单次工具调用                                                        */
/* ------------------------------------------------------------------ */

/**
 * 执行一次工具调用（含审批、事件、落库、护栏扫描）。
 * @returns {Promise<{ok:boolean,status:string,summary:string,preview:string,evidence:object,forModelText:string,durationMs:number,requiresApproval:boolean}>}
 */
export async function executeToolCall({ id, name, args = {}, ctx = {}, runId = null } = {}) {
  const startedAt = Date.now();
  const callId = id || newId('tc');
  const tools = ctx.tools || [];
  const tool = findTool(tools, name);
  const safeArgs = args && typeof args === 'object' ? args : {};
  const risk = tool ? toolRisk(tool) : 'read';
  const requiresApproval = tool ? toolNeedsApproval(tool, ctx.settings) : false;

  emitSafe(ctx.emit, 'tool.call', {
    id: callId,
    name,
    args: safeArgs,
    risk,
    requiresApproval,
  });

  const finish = ({ ok, status, result, summary, error, decision = null, approvalId = null }) => {
    const durationMs = Date.now() - startedAt;
    const preview = result
      ? truncate(typeof result === 'string' ? result : JSON.stringify(result), TOOL_PREVIEW_LIMIT)
      : truncate(error || '', TOOL_PREVIEW_LIMIT);
    const summaryText = summary || (ok ? '完成' : `失败：${error || '未知错误'}`);

    try {
      db.collection(COLLECTIONS.toolCalls).insert({
        id: newId('tcl'),
        runId: runId || ctx.runId || null,
        name,
        args: safeArgs,
        resultPreview: preview,
        status,
        risk,
        approvedBy: approvalId ? `${approvalId}:${decision}` : undefined,
        durationMs,
        error: error || null,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn(`[executor] tool_calls 写入失败: ${err.message}`);
    }
    try {
      recordTrace({
        runId: runId || ctx.runId || null,
        kind: 'tool',
        name,
        status: status === 'ok' ? 'ok' : 'error',
        startedAt: new Date(startedAt).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs,
        error: error || null,
        meta: {
          callId,
          args: truncate(JSON.stringify(safeArgs), 800),
          requiresApproval,
          decision,
          resultPreview: preview,
        },
      });
    } catch {
      /* ignore */
    }
    emitSafe(ctx.emit, 'tool.result', {
      id: callId,
      name,
      ok,
      summary: summaryText,
      preview,
      durationMs,
    });
    const forModelPayload = result && typeof result === 'object' ? { ok, result } : { ok, result: result ?? summaryText };
    if (!ok && error) forModelPayload.error = error;
    if (status === 'denied') {
      forModelPayload.denied = true;
      forModelPayload.error = '用户拒绝了该操作。不要重复发起同一操作，请说明情况或改用其他方案。';
    }
    return {
      ok,
      status,
      summary: summaryText,
      preview,
      evidence: {
        tool: name,
        ok,
        status,
        summary: summaryText,
        preview,
        risk,
        data: name === 'knowledge_search' && Array.isArray(result?.results) ? result.results : undefined,
      },
      forModelText: fitBudget(JSON.stringify(forModelPayload), MODEL_TOOL_RESULT_LIMIT),
      durationMs,
      requiresApproval,
    };
  };

  if (!tool) {
    return finish({
      ok: false,
      status: 'error',
      error: `工具不存在或当前上下文不可用：${name}`,
    });
  }

  // 参数浅校验：必填项缺失直接返回给模型自己纠正
  const required = Array.isArray(tool.params?.required) ? tool.params.required : [];
  const missing = required.filter((key) => safeArgs[key] === undefined || safeArgs[key] === null || safeArgs[key] === '');
  if (missing.length) {
    return finish({ ok: false, status: 'error', error: `缺少必填参数：${missing.join('、')}` });
  }

  // 审批
  let approvalDecision = null;
  let approvalId = null;
  if (requiresApproval) {
    const approval = await requestApproval({
      runId: runId || ctx.runId,
      channel: ctx.channel,
      tool: name,
      args: safeArgs,
      risk,
      reason: `${toolTitle(tool)}（风险等级 ${risk}）按当前审批策略需要人工确认，请核对参数后批准或拒绝。`,
      timeoutMs: Math.max(60000, Number(ctx.settings?.toolTimeoutMs || 45000) * 2),
      signal: ctx.control?.controller?.signal || null,
      meta: { callId },
    });
    approvalDecision = approval.decision;
    approvalId = approval.approvalId;
    if (!approval.approved) {
      return finish({
        ok: false,
        status: approval.decision === 'timeout' ? 'timeout' : 'denied',
        error: approval.decision === 'timeout' ? '审批超时，操作已自动拒绝' : `操作未获批准（${approval.decision}）`,
        summary: approval.decision === 'timeout' ? '审批超时，工具未执行' : '用户拒绝，工具未执行',
        decision: approval.decision,
        approvalId,
      });
    }
  }

  // 执行（带超时兜底；工具内部也会处理取消）
  const timeoutMs = Math.max(5000, Number(tool.timeoutMs || ctx.settings?.toolTimeoutMs || 45000));
  let timer = null;
  let result;
  try {
    if (ctx.control?.controller?.signal?.aborted) throwIfAborted(ctx.control);
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error(`工具执行超时（${timeoutMs}ms）`), { code: 'TOOL_TIMEOUT' }));
      }, timeoutMs);
      timer.unref?.();
    });
    result = await Promise.race([Promise.resolve().then(() => tool.execute(safeArgs, ctx)), timeoutPromise]);
  } catch (err) {
    if (err?.code === 'TOOL_TIMEOUT') {
      return finish({
        ok: false,
        status: 'timeout',
        error: `工具执行超时（${timeoutMs}ms），已放弃等待`,
        decision: approvalDecision,
        approvalId,
      });
    }
    if (ctx.control?.cancelled) {
      return finish({
        ok: false,
        status: 'error',
        error: '运行已取消',
        summary: '运行已取消，工具执行中断',
        decision: approvalDecision,
        approvalId,
      });
    }
    return finish({
      ok: false,
      status: 'error',
      error: `工具执行异常：${shortError(err)}`,
      decision: approvalDecision,
      approvalId,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (result === undefined || result === null) result = { ok: true };
  if (typeof result !== 'object') result = { ok: true, value: result };
  const ok = result.ok !== false;

  // 外部内容护栏扫描（检索/网页/命令输出都视为不可信数据）
  const externalText = buildExternalText(result);
  if (externalText) {
    try {
      const scan = scanExternalContent(externalText, `工具 ${name} 返回内容`);
      for (const warning of scan.warnings) emitSafe(ctx.emit, 'guard.warning', warning);
    } catch {
      /* ignore */
    }
  }

  const summary = summarizeToolResult(name, result);
  return finish({
    ok,
    status: ok ? 'ok' : 'error',
    result,
    summary,
    error: ok ? null : result.error || result.reason || '工具返回失败',
    decision: approvalDecision,
    approvalId,
  });
}

/* ------------------------------------------------------------------ */
/* 步骤执行                                                            */
/* ------------------------------------------------------------------ */

/**
 * 执行一个计划步骤（LLM + 工具循环）。
 * @returns {Promise<{status:string, summary:string, evidence:Array, usage:object, routes:Array, route:object|null, toolCallCount:number, durationMs:number}>}
 */
export async function executeStep({
  step,
  index = 0,
  total = 1,
  run,
  plan,
  userGoal = '',
  profile = config.defaultProfile,
  settings = null,
  control = null,
  channel = null,
  emit = null,
  toolCtx = null,
  memoryText = '',
  evidence = [],
  stepSummaries = [],
  history = [],
  systemPrompt = null,
  contextNote = '',
  modelOverride = null,
  attachment = null,
} = {}) {
  const startedAt = Date.now();
  const usage = emptyUsage();
  const routes = [];
  const stepEvidence = [];
  const deniedTools = new Set();
  let toolCallCount = 0;

  const basePrompt = systemPrompt || getActiveContent('executor') || '你是步骤执行器，负责完成当前计划步骤。';
  const tools = toolCtx?.tools || [];
  const toolsOk = tools.length > 0 && roleSupportsTools('executor', profile);
  const toolNames = tools.map((tool) => tool.name);

  const systemParts = [basePrompt];
  if (contextNote) systemParts.push(contextNote);
  systemParts.push(
    toolsOk
      ? `\n当前可用工具：${toolNames.join('、')}。工具调用由系统以 function calling 协议处理，工具结果由系统返回；绝不编造工具结果。`
      : '\n当前模型/上下文不支持原生工具调用：请直接基于已知信息作答；若确实需要工具，请说明需要用户授权或切换模型。'
  );
  if (memoryText) systemParts.push(`\n可参考的长期记忆：\n${memoryText}`);

  const stepSummariesText = (stepSummaries || [])
    .map((item) => `- ${item.title}：${truncate(item.summary || '', 400)}`)
    .join('\n');
  const evidenceText = (evidence || [])
    .slice(-12)
    .map((item) => `- [${item.tool}] ${item.ok ? '成功' : '失败'}：${truncate(item.summary || item.preview || '', 500)}`)
    .join('\n');

  const messages = [{ role: 'system', content: systemParts.join('\n') }];
  for (const message of (history || []).slice(-6)) {
    if (!message?.content) continue;
    messages.push({ role: message.role === 'assistant' ? 'assistant' : 'user', content: truncate(message.content, 2500) });
  }
  messages.push({
    role: 'user',
    content: (() => {
      const attachmentText = buildAttachmentText(attachment);
      const text = [
        `## 用户目标\n${truncate(userGoal || run?.input || '', 2000)}`,
        `## 计划摘要\n${truncate(plan?.summary || '', 800)}`,
        stepSummariesText ? `## 已完成步骤结论\n${stepSummariesText}` : '',
        evidenceText ? `## 已有工具结果/检索证据\n${evidenceText}` : '',
        `## 当前步骤（${index + 1}/${total}）\n标题：${step.title}\n要求：${truncate(step.detail || step.title, 1500)}`,
        attachmentText,
        '请执行当前步骤。需要时调用工具获取事实，完成后用 1~2 句话总结本步产出的关键结论。',
      ]
        .filter(Boolean)
        .join('\n\n');
      const images = Array.isArray(attachment?.images) ? attachment.images.slice(0, 4) : [];
      if (images.length && roleSupportsVision('executor', profile)) {
        return [
          { type: 'text', text },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ];
      }
      return text;
    })(),
  });

  const openAITools = toolsOk ? toOpenAITools(tools) : null;
  const maxRounds = Math.max(2, Number(config.maxToolRounds) || 12);
  let rounds = 0;
  let finalText = '';
  let lastRoute = null;

  for (; rounds < maxRounds; rounds += 1) {
    throwIfAborted(control);
    const { result, route } = await runRoleChat({
      role: 'executor',
      profile,
      messages,
      tools: openAITools,
      toolChoice: 'auto',
      purpose: 'execute',
      runId: run?.id || null,
      signal: control?.controller?.signal || null,
      emit,
      temperature: 0.3,
      maxTokens: 4096,
      timeoutMs: 150000,
      modelOverride,
    });
    addUsage(usage, result.usage, result.costUsd);
    routes.push(route);
    lastRoute = route;

    const toolCalls = result.toolCalls || [];
    if (!toolCalls.length) {
      finalText = String(result.content || '').trim();
      break;
    }

    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments },
      })),
    });

    for (const toolCall of toolCalls) {
      throwIfAborted(control);
      const parsedArgs = parseToolArgs(toolCall.arguments);
      if (!parsedArgs) {
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: JSON.stringify({ ok: false, error: '工具参数不是合法 JSON，请重新调用并给出合法参数' }),
        });
        continue;
      }
      // 本次步骤内已被用户拒绝/超时的工具：不再重复请求审批，直接告知模型
      if (deniedTools.has(toolCall.name)) {
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: JSON.stringify({
            ok: false,
            denied: true,
            error: '该操作已在本步骤被用户拒绝或超时，本次运行内不再重复请求审批。请直接向用户说明未执行，或改用其他不需要审批的方案。',
          }),
        });
        continue;
      }
      const outcome = await executeToolCall({
        id: toolCall.id,
        name: toolCall.name,
        args: parsedArgs,
        ctx: toolCtx,
        runId: run?.id || null,
      });
      toolCallCount += 1;
      if (outcome.status === 'denied' || outcome.status === 'timeout') deniedTools.add(toolCall.name);
      stepEvidence.push(outcome.evidence);
      messages.push({ role: 'tool', tool_call_id: toolCall.id, content: outcome.forModelText });
      if (outcome.status === 'error' && outcome.summary.includes('运行已取消')) {
        throwIfAborted(control);
      }
    }
  }

  if (!finalText) {
    // 工具轮次用尽：要求模型在不调用工具的情况下收尾总结
    try {
      throwIfAborted(control);
      const { result, route } = await runRoleChat({
        role: 'executor',
        profile,
        messages: [
          ...messages,
          {
            role: 'user',
            content:
              '工具调用轮次已用完。请基于以上已知的工具结果，用 1~2 句话总结当前步骤的关键结论；不要编造缺失信息，信息不足就如实说明缺口。',
          },
        ],
        tools: null,
        purpose: 'execute',
        runId: run?.id || null,
        signal: control?.controller?.signal || null,
        emit,
        temperature: 0.3,
        maxTokens: 1200,
        timeoutMs: 90000,
        modelOverride,
      });
      addUsage(usage, result.usage, result.costUsd);
      routes.push(route);
      lastRoute = route;
      finalText = String(result.content || '').trim();
    } catch (err) {
      if (control?.cancelled || control?.timedOut) throw err;
      finalText = '已达到工具调用轮次上限，基于已有工具结果完成本步骤。';
    }
  }

  return {
    status: 'done',
    summary: truncate(finalText || '完成当前步骤', 2000),
    evidence: stepEvidence,
    usage,
    routes,
    route: lastRoute,
    toolCallCount,
    durationMs: Date.now() - startedAt,
    rawMessages: messages,
  };
}
