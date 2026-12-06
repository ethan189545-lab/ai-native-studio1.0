/**
 * loop.mjs — Agent 运行主流程（契约 §5.1 / §5.2 / §5.9 / §5.10）。
 *
 * 一次 run 的完整生命周期：
 *   run.started -> 护栏 + 记忆召回 -> planning(plan) -> retrieving(citations)
 *   -> executing(team 或 逐步骤 + 工具循环) -> verifying(critic) -> composing(流式 message.delta)
 *   -> 保存 message/run/trace -> message.done -> run.done
 *
 * 失败：run.error + run.done(failed)；取消：run.done(cancelled)；超时：run.error(TIMEOUT) + run.done(failed)。
 * run.done 发出后异步做「记忆抽取 + 会话标题」增强，不阻塞用户。
 */
import { readFileSync } from 'node:fs';
import { config, roleChain, supports } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { getSettings } from '../settings.mjs';
import { getActiveContent } from '../prompts.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { recallMemories, formatMemoriesForPrompt, toMemoryUsedItems } from '../memory/index.mjs';
import { extractMemoriesFromExchange } from '../memory/extractor.mjs';
import {
  searchKnowledgeSmart,
  toCitations,
  shouldRetrieve,
  mergeCitations,
} from '../rag/index.mjs';
import { planRun } from './planner.mjs';
import { executeStep } from './executor.mjs';
import { verifyEvidence } from './verifier.mjs';
import { composeAnswer } from './composer.mjs';
import { executeTeamRun, resetChildCounters } from './team.mjs';
import { buildToolContext } from './tools/index.mjs';
import { startTrace, endTrace, recordTrace } from './trace.mjs';
import { cancelApprovalsForRun } from './approvals.mjs';
import { scanUserInput, guardSystemNote } from './guardrails.mjs';
import { finishRun, throwIfAborted } from './run-state.mjs';
import { addUsage, emptyUsage, nowIso, shortError, truncate, usagePublic, uniqueBy } from './util.mjs';

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function emitSafe(emit, type, data) {
  if (typeof emit !== 'function') return;
  try {
    emit(type, data);
  } catch (err) {
    console.warn(`[loop] 事件 ${type} 发送失败: ${err.message}`);
  }
}

function routePublic(route) {
  if (!route) return null;
  return {
    providerId: route.providerId || null,
    modelId: route.modelId || null,
    fallback: Boolean(route.fallback),
  };
}

function dedupeFallbacks(routes = []) {
  const items = [];
  for (const route of routes) {
    for (const fallback of route?.fallbacks || []) {
      items.push({
        providerId: fallback.providerId || null,
        modelId: fallback.modelId || null,
        reason: truncate(fallback.reason || fallback.error || '', 200),
        status: fallback.status || null,
      });
    }
  }
  return uniqueBy(items, (item) => `${item.providerId}:${item.modelId}:${item.reason}`);
}

/** 读取会话历史（排除本轮消息） */
function loadHistory(sessionId, runId, limit = 10) {
  if (!sessionId) return [];
  try {
    const docs = db
      .collection(COLLECTIONS.messages)
      .find((m) => m.sessionId === sessionId && m.runId !== runId && (m.role === 'user' || m.role === 'assistant'))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return docs.slice(-limit).map((m) => ({ role: m.role, content: truncate(m.content, 2500) }));
  } catch {
    return [];
  }
}

/** 读取本轮附件：图片转 data URL；文本文件读取内容 */
function prepareAttachments(attachmentIds = []) {
  const result = { images: [], files: [], note: '' };
  const notes = [];
  for (const id of attachmentIds || []) {
    let record;
    try {
      record = db.collection(COLLECTIONS.uploads).get(id);
    } catch {
      record = null;
    }
    if (!record) continue;
    if (record.kind === 'image') {
      try {
        const buffer = readFileSync(record.path);
        const mime = record.mime || 'image/png';
        result.images.push(`data:${mime};base64,${buffer.toString('base64')}`);
        notes.push(`图片 ${record.name}（已作为视觉输入提供，无需在磁盘查找文件）`);
      } catch {
        notes.push(`图片 ${record.name}（读取失败，已忽略）`);
      }
    } else {
      let text = '';
      try {
        if ((record.size || 0) <= 200 * 1024) text = readFileSync(record.path, 'utf8');
      } catch {
        text = '';
      }
      result.files.push({ name: record.name, text });
      notes.push(`文件 ${record.name}${text ? '（内容已附在消息中）' : '（二进制或过大，未解析）'}`);
    }
  }
  result.note = notes.join('；');
  return result;
}

function refreshSession(sessionId, runId, messageId = null) {
  if (!sessionId) return;
  const sessions = db.collection(COLLECTIONS.sessions);
  const session = sessions.get(sessionId);
  if (!session) return;
  const messageCount = db.collection(COLLECTIONS.messages).count((m) => m.sessionId === sessionId);
  sessions.update(sessionId, {
    messageCount,
    lastRunId: runId || session.lastRunId || null,
    updatedAt: nowIso(),
  });
}

/* ------------------------------------------------------------------ */
/* run 结束后的异步增强：会话标题 + 自动记忆                            */
/* ------------------------------------------------------------------ */

async function maybeGenerateTitle({ sessionId, runId, input, answer, profile }) {
  const sessions = db.collection(COLLECTIONS.sessions);
  const session = sessions.get(sessionId);
  if (!session || session.titleWasAuto === false) return;
  const prompt = getActiveContent('title.generator');
  if (!prompt) return;
  try {
    const { result } = await runRoleChat({
      role: 'memory',
      profile,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: `用户：${truncate(input, 600)}\n助手：${truncate(answer, 1000)}` },
      ],
      purpose: 'title',
      runId,
      temperature: 0.3,
      maxTokens: 60,
      timeoutMs: 25000,
    });
    const title = String(result.content || '')
      .replace(/[\r\n"'“”「」『』]/g, '')
      .trim()
      .slice(0, 24);
    if (title) sessions.update(sessionId, { title, titleWasAuto: false, updatedAt: nowIso() });
  } catch (err) {
    console.warn(`[loop] 会话标题生成失败（忽略）: ${err.message}`);
  }
}

async function afterRunEnhance({ runId, sessionId, input, answer, settings, profile }) {
  if (!answer) return;
  await maybeGenerateTitle({ sessionId, runId, input, answer, profile });
  if (settings?.autoMemory !== false) {
    await extractMemoriesFromExchange({ runId, sessionId, input, answer, profile, settings });
  }
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

/**
 * 异步执行一次 run（由 POST /api/chat 触发，不阻塞 HTTP 响应）。
 * @param {{runId:string, sessionId:string, mode?:string, profile?:string, input:string,
 *   attachments?:string[], control:object, channel:object}} params
 */
export async function executeRun({ runId, sessionId, mode = 'single', profile = config.defaultProfile, input = '', attachments = [], control, channel, modelOverride = null }) {
  const runCol = db.collection(COLLECTIONS.runs);
  const settings = getSettings();
  const t0 = Date.now();
  const usage = emptyUsage();
  const routeSummary = { planner: null, executor: null, composer: null, fallbacks: [] };
  const allRoutes = [];
  const emit = (type, data) => {
    try {
      channel?.emit?.(type, data);
    } catch (err) {
      console.warn(`[loop] 事件 ${type} 发送失败: ${err.message}`);
    }
  };

  let run = runCol.get(runId);
  if (!run) {
    console.warn(`[loop] run 不存在: ${runId}`);
    return;
  }
  const runTraceId = startTrace({
    runId,
    kind: 'run',
    name: 'agent.run',
    meta: { mode, profile, input: truncate(input, 500) },
  });

  let plan = null;
  let citations = [];
  let messageId = null;
  let messageContent = '';
  let errorMessage = '';
  let verification = null;
  let teamResult = null;

  try {
    emit('run.started', { runId, sessionId, input, mode });
    throwIfAborted(control);

    // ---------- 0) 护栏 ----------
    const userGuard = scanUserInput(input);
    for (const warning of userGuard.warnings) emit('guard.warning', warning);
    const attachmentInfo = prepareAttachments(attachments);

    // ---------- 1) 记忆召回 ----------
    let memoryItems = [];
    try {
      memoryItems = recallMemories({ query: input, sessionId, limit: 6 });
    } catch (err) {
      console.warn(`[loop] 记忆召回失败: ${err.message}`);
    }
    if (memoryItems.length) emit('memory.used', { items: toMemoryUsedItems(memoryItems) });
    const memoryText = formatMemoriesForPrompt(memoryItems);
    const history = loadHistory(sessionId, runId);

    // ---------- 2) 规划 ----------
    emit('status', { phase: 'planning', label: '正在理解目标并规划' });
    const planRes = await planRun({
      run,
      input,
      sessionId,
      memoryText,
      history,
      profile,
      control,
      emit,
      settings,
      attachmentNote: attachmentInfo.note,
      guardNote: guardSystemNote({ userInjection: userGuard.injection }),
    });
    plan = planRes.plan;
    addUsage(usage, planRes.usage, planRes.costUsd);
    allRoutes.push(planRes.route);
    routeSummary.planner = routePublic(planRes.route);
    runCol.update(runId, { plan, route: routeSummary, status: 'running', updatedAt: nowIso() });
    emit('plan', plan);
    throwIfAborted(control);

    // ---------- 3) 检索 ----------
    if (!plan.needsClarification && (plan.needsRetrieval || shouldRetrieve(input))) {
      emit('status', { phase: 'retrieving', label: '正在检索知识库' });
      try {
        const retrieval = await searchKnowledgeSmart({
          query: `${input}\n${plan.summary || ''}`,
          profile,
          runId,
          signal: control?.controller?.signal || null,
          topK: 5,
        });
        citations = toCitations(retrieval.results || []);
        if (citations.length) emit('citations', { items: citations });
      } catch (err) {
        if (control?.cancelled || control?.timedOut) throw err;
        console.warn(`[loop] 知识库检索失败（继续执行）: ${err.message}`);
      }
      throwIfAborted(control);
    }

    // ---------- 4) 执行 ----------
    let evidence = [];
    let stepSummaries = [];

    if (!plan.needsClarification) {
      emit('status', {
        phase: 'executing',
        label: mode === 'team' ? 'AI 团队执行中' : '正在执行任务',
      });
      const toolCtx = buildToolContext({
        run,
        sessionId,
        channel,
        emit,
        profile,
        settings,
        control,
        depth: Number(run.depth) || 0,
        rootRunId: run.rootRunId || run.id,
        attachments,
      });

      if (mode === 'team') {
        teamResult = await executeTeamRun({
          run,
          plan,
          input,
          profile,
          settings,
          control,
          channel,
          emit,
          history,
          memoryText,
        });
        addUsage(usage, teamResult.usage, teamResult.usage?.costUsd || 0);
        evidence = teamResult.evidence || [];
        citations = mergeCitations(citations, teamResult.citations || []);
        if (teamResult.citations?.length) emit('citations', { items: citations });
        stepSummaries = teamResult.summaries || [];
        // 团队模式下计划步骤视为由成员完成
        plan.steps = plan.steps.map((step, index) => ({
          ...step,
          status: 'done',
          result: stepSummaries[index]?.summary || stepSummaries[0]?.summary || '由 AI 团队完成',
        }));
        runCol.update(runId, {
          plan,
          team: teamResult.team,
          route: routeSummary,
          updatedAt: nowIso(),
        });
        if (teamResult.route) {
          allRoutes.push(teamResult.route);
          routeSummary.executor = routePublic(teamResult.route);
        }
      } else {
        const totalSteps = plan.steps.length;
        for (let index = 0; index < plan.steps.length; index += 1) {
          throwIfAborted(control);
          const step = plan.steps[index];
          step.status = 'running';
          runCol.update(runId, { plan: clonePlan(plan), route: routeSummary, updatedAt: nowIso() });
          emit('step.started', { stepId: step.id, title: step.title, index, total: totalSteps });
          try {
            const stepResult = await executeStep({
              step,
              index,
              total: totalSteps,
              run,
              plan,
              userGoal: input,
              profile,
              settings,
              control,
              channel,
              emit,
              toolCtx,
              memoryText,
              evidence,
              stepSummaries,
              history,
              modelOverride,
              attachment: attachmentInfo,
            });
            addUsage(usage, stepResult.usage, stepResult.usage?.costUsd || 0);
            evidence.push(...stepResult.evidence);
            stepSummaries.push({ stepId: step.id, title: step.title, summary: stepResult.summary });
            step.status = 'done';
            step.result = stepResult.summary;
            if (stepResult.route) {
              allRoutes.push(stepResult.route);
              routeSummary.executor = routePublic(stepResult.route);
            }
            emit('step.done', { stepId: step.id, status: 'done', summary: truncate(stepResult.summary, 800) });
          } catch (err) {
            if (control?.cancelled || control?.timedOut) throw err;
            step.status = 'failed';
            step.result = shortError(err, 500);
            emit('step.done', { stepId: step.id, status: 'failed', summary: `步骤失败：${shortError(err, 300)}` });
          } finally {
            runCol.update(runId, { plan: clonePlan(plan), route: routeSummary, updatedAt: nowIso() });
          }
        }
      }
    }

    // ---------- 5) 审查 ----------
    if (!plan.needsClarification) {
      emit('status', { phase: 'verifying', label: '正在审查证据与结论' });
      verification = await verifyEvidence({
        run,
        input,
        plan,
        evidence,
        citations,
        profile,
        control,
        emit,
        settings,
      });
      addUsage(usage, verification.usage, verification.costUsd || 0);
      if (verification.route) allRoutes.push(verification.route);
    }

    // ---------- 6) 撰写 ----------
    emit('status', { phase: 'composing', label: '正在撰写回答' });
    const composerGoal = plan.needsClarification
      ? `${input}\n\n【系统提示】任务信息不足，请只向用户提出一个最关键的澄清问题：${plan.clarifyQuestion || '请补充完成任务所需的关键信息'}。不要编造答案。`
      : input;
    const composed = await composeAnswer({
      run,
      session: null,
      input: composerGoal,
      plan,
      evidence,
      citations,
      memoryText,
      stepSummaries,
      teamResult,
      profile,
      control,
      channel,
      emit,
      settings,
      history,
      attachment: attachmentInfo,
      guardNote: guardSystemNote({ userInjection: userGuard.injection }),
      revisionHint: verification?.needsRevision ? verification.revisionHint : '',
      modelOverride,
    });
    addUsage(usage, composed.usage, composed.costUsd || 0);
    allRoutes.push(composed.route);
    routeSummary.composer = routePublic(composed.route);
    if (Array.isArray(composed.citations) && composed.citations.length) citations = composed.citations;
    throwIfAborted(control);

    // ---------- 7) 落库 + 事件 ----------
    messageContent = composed.content || '';
    messageId = newId('msg');
    db.collection(COLLECTIONS.messages).insert({
      id: messageId,
      sessionId,
      runId,
      role: 'assistant',
      content: messageContent,
      citations,
      ui: composed.ui || null,
      meta: {
        confidenceNote: composed.confidenceNote,
        nextSteps: composed.nextSteps || [],
        ...(composed.meta && typeof composed.meta === 'object' ? composed.meta : {}),
      },
      route: routeSummary.composer,
      usage: usagePublic(usage),
      confidence: composed.confidence,
      createdAt: nowIso(),
    });

    emit('message.done', {
      messageId,
      content: messageContent,
      confidence: composed.confidence,
      confidenceNote: composed.confidenceNote,
      usage: usagePublic(usage),
      route: routeSummary.composer,
      citations,
    });

    const durationMs = Date.now() - t0;
    const finalUsage = usagePublic(usage);
    routeSummary.fallbacks = dedupeFallbacks(allRoutes);
    runCol.update(runId, {
      status: 'done',
      messageId,
      plan: clonePlan(plan),
      route: routeSummary,
      citations,
      confidence: composed.confidence,
      verification: verification
        ? {
            ok: verification.ok,
            skipped: Boolean(verification.skipped),
            confidence: verification.confidence,
            issues: verification.issues || [],
            needsRevision: Boolean(verification.needsRevision),
          }
        : null,
      team: teamResult?.team || null,
      usage: finalUsage,
      endedAt: nowIso(),
      durationMs,
      error: null,
    });
    refreshSession(sessionId, runId);
    endTrace(runTraceId, {
      status: 'done',
      meta: { mode, durationMs, messageId, tokens: finalUsage.totalTokens, citations: citations.length },
    });
    emit('run.done', { status: 'done', durationMs, usage: finalUsage, messageId });
    run = runCol.get(runId) || run;
  } catch (err) {
    const cancelled = Boolean(control?.cancelled);
    const timedOut = Boolean(control?.timedOut);
    const status = cancelled ? 'cancelled' : 'failed';
    errorMessage = cancelled
      ? '运行已取消'
      : timedOut
        ? `运行超时（超过 ${Math.round(Number(config.maxRunMs) / 60000)} 分钟）`
        : shortError(err, 600);
    const durationMs = Date.now() - t0;
    const finalUsage = usagePublic(usage);
    routeSummary.fallbacks = dedupeFallbacks(allRoutes);

    if (!cancelled) emit('run.error', { message: errorMessage, code: timedOut ? 'TIMEOUT' : err?.code || 'RUN_FAILED' });

    try {
      runCol.update(runId, {
        status,
        error: cancelled ? null : errorMessage,
        plan: plan ? clonePlan(plan) : run.plan || null,
        route: routeSummary,
        citations,
        usage: finalUsage,
        endedAt: nowIso(),
        durationMs,
        messageId: null,
      });
    } catch (updateErr) {
      console.warn(`[loop] run 状态写入失败: ${updateErr.message}`);
    }
    refreshSession(sessionId, runId);
    endTrace(runTraceId, {
      status: cancelled ? 'error' : 'error',
      error: errorMessage,
      meta: { mode, durationMs, cancelled, timedOut },
    });
    emit('run.done', {
      status,
      durationMs,
      usage: finalUsage,
      messageId: null,
      error: cancelled ? undefined : errorMessage,
    });
  } finally {
    // 清理：残留审批、运行控制、子代理计数
    try {
      cancelApprovalsForRun(runId, '运行已结束');
    } catch {
      /* ignore */
    }
    finishRun(runId);
    resetChildCounters(run?.rootRunId || runId);
    // 后台增强（不阻塞；错误只记日志）
    if (!control?.cancelled && messageContent) {
      afterRunEnhance({
        runId,
        sessionId,
        input,
        answer: messageContent,
        settings,
        profile,
      }).catch((err) => console.warn(`[loop] run 后增强失败: ${err.message}`));
    }
  }
}

function clonePlan(plan) {
  try {
    return JSON.parse(JSON.stringify(plan));
  } catch {
    return plan;
  }
}
