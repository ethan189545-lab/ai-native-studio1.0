/**
 * team.mjs — AI 控制 AI 的团队模式（契约 §5.6）。
 *
 * 流程：总控(team.supervisor) 拆解 -> 为每个成员创建子运行（parentRunId/depth）
 *       -> 按依赖波次并行执行（各自独立模型、受限工具集）-> 汇总产出进入 composer。
 *
 * 硬约束：单次团队 ≤4 个成员；子运行 depth ≤ 2；同一根运行累计派生 ≤4 个子代理。
 */
import { config, getModel, roleChain } from '../config.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { newId } from '../store.mjs';
import { getActiveContent } from '../prompts.mjs';
import { createRunChannel } from '../hub.mjs';
import { runRoleChat } from '../llm/router.mjs';
import { executeStep } from './executor.mjs';
import { buildToolContext } from './tools/index.mjs';
import { throwIfAborted } from './run-state.mjs';
import { addUsage, emptyUsage, parseJsonLoose, shortError, truncate, uniqueBy } from './util.mjs';

export const MAX_MEMBERS = 4;
export const MAX_DEPTH = 2;
export const MAX_CHILDREN_PER_ROOT = 4;

const VALID_ROLES = new Set(['researcher', 'executor', 'critic', 'writer']);
const ROLE_LABELS = {
  researcher: '研究员',
  executor: '执行者',
  critic: '审查员',
  writer: '撰写者',
};
const ROLE_DUTIES = {
  researcher: '负责检索与信息收集：优先用 knowledge_search / http_fetch 获取事实，输出带依据的要点。',
  executor: '负责执行具体操作：按任务要求调用工具完成实际操作并报告结果。',
  critic: '负责独立审查：指出产出中的错误、缺口、幻觉风险，给出可执行修改建议。',
  writer: '负责整合：把已有材料整理成结构清晰、可直接交付的内容。',
};

/** @type {Map<string, number>} rootRunId -> 已派生数量 */
const childCounters = new Map();

function emitSafe(emit, type, data) {
  if (typeof emit !== 'function') return;
  try {
    emit(type, data);
  } catch (err) {
    console.warn(`[team] 事件 ${type} 发送失败: ${err.message}`);
  }
}

function bumpChildCounter(rootRunId) {
  const key = rootRunId || 'unknown';
  const next = (childCounters.get(key) || 0) + 1;
  childCounters.set(key, next);
  return next;
}

export function resetChildCounters(rootRunId) {
  if (rootRunId) childCounters.delete(rootRunId);
}

function counterOf(rootRunId) {
  return childCounters.get(rootRunId || 'unknown') || 0;
}

function resolveMemberModel(modelHint, profile) {
  const hintText = String(modelHint || '').trim();
  if (hintText.includes(':')) {
    const [providerId, ...rest] = hintText.split(':');
    const modelId = rest.join(':');
    const entry = getModel(providerId.trim(), modelId.trim());
    if (entry && !entry.provider?.restricted) {
      return { providerId: providerId.trim(), modelId: modelId.trim() };
    }
  }
  try {
    const chain = roleChain('subagent', profile || config.defaultProfile);
    const usable = chain.find((candidate) => !candidate.provider?.restricted);
    if (usable) return { providerId: usable.providerId, modelId: usable.modelId };
    return { providerId: chain[0].providerId, modelId: chain[0].modelId };
  } catch {
    return { providerId: 'deepseek', modelId: 'deepseek-v4.1-flash' };
  }
}

function detectCycle(assignments) {
  const ids = new Set(assignments.map((a) => a.id));
  const state = new Map();
  const graph = new Map(assignments.map((a) => [a.id, (a.dependsOn || []).filter((d) => ids.has(d))]));
  const visit = (id, stack) => {
    if (state.get(id) === 'done') return false;
    if (state.get(id) === 'visiting') return true;
    state.set(id, 'visiting');
    for (const dep of graph.get(id) || []) {
      if (visit(dep, stack)) return true;
    }
    state.set(id, 'done');
    return false;
  };
  for (const id of ids) if (visit(id, [])) return true;
  return false;
}

/** 总控输出归一化；不合法时给出确定性的兜底编排（基于计划步骤） */
export function normalizeAssignments(parsed, plan, input) {
  const raw = Array.isArray(parsed?.assignments) ? parsed.assignments.slice(0, MAX_MEMBERS) : [];
  const seen = new Set();
  const assignments = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i] || {};
    const role = VALID_ROLES.has(item.role) ? item.role : 'executor';
    let id = String(item.id || `a${i + 1}`).trim();
    if (!/^[a-zA-Z0-9_-]{1,24}$/.test(id) || seen.has(id)) id = `a${i + 1}`;
    if (seen.has(id)) continue;
    const task = String(item.task || '').trim();
    if (!task) continue;
    seen.add(id);
    assignments.push({
      id,
      role,
      task: truncate(task, 1500),
      model: String(item.model || '').trim() || null,
      dependsOn: Array.isArray(item.dependsOn) ? item.dependsOn.map(String) : [],
    });
  }
  // 清理依赖：只保留存在的 id，去环
  const ids = new Set(assignments.map((a) => a.id));
  let clean = assignments.map((a) => ({
    ...a,
    dependsOn: a.dependsOn.filter((dep) => dep !== a.id && ids.has(dep)),
  }));
  if (clean.length && detectCycle(clean)) {
    clean = clean.map((a) => ({ ...a, dependsOn: [] }));
  }
  if (clean.length) return clean;

  // 兜底编排：researcher（需要检索时）-> executor（按计划步骤）-> critic -> writer
  const fallback = [];
  const goal = truncate(String(input || ''), 800);
  if (plan?.needsRetrieval) {
    fallback.push({
      id: 'a1',
      role: 'researcher',
      task: `检索并整理与以下目标相关的资料，输出带来源的要点：${goal}`,
      model: null,
      dependsOn: [],
    });
  }
  const execCount = plan?.needsRetrieval ? 2 : 3;
  const steps = (plan?.steps || []).slice(0, execCount);
  for (let i = 0; i < steps.length; i += 1) {
    fallback.push({
      id: `a${fallback.length + 1}`,
      role: 'executor',
      task: `围绕目标完成这一部分工作并给出结论。用户目标：${goal}\n本部分任务：${truncate(steps[i].title, 120)} —— ${truncate(steps[i].detail, 500)}`,
      model: null,
      dependsOn: plan?.needsRetrieval && fallback.length === 1 ? ['a1'] : [],
    });
  }
  if (fallback.length < MAX_MEMBERS) {
    fallback.push({
      id: `a${fallback.length + 1}`,
      role: 'critic',
      task: `独立审查前面各代理的产出，指出错误、遗漏与风险，并给出改进建议。用户目标：${goal}`,
      model: null,
      dependsOn: fallback.length ? [fallback[fallback.length - 1].id] : [],
    });
  }
  const sliced = fallback.slice(0, MAX_MEMBERS);
  if (!sliced.length) {
    sliced.push({
      id: 'a1',
      role: 'executor',
      task: `完成用户目标：${goal}`,
      model: null,
      dependsOn: [],
    });
  }
  return sliced;
}

function persistTeam(runId, team) {
  try {
    db.collection(COLLECTIONS.runs).update(runId, { team });
  } catch (err) {
    console.warn(`[team] run.team 写入失败: ${err.message}`);
  }
}

function publicMembers(members) {
  return members.map((member) => ({
    id: member.id,
    role: member.role,
    providerId: member.providerId,
    modelId: member.modelId,
    task: member.task,
    status: member.status,
    tokens: member.tokens || 0,
    costUsd: Number((member.costUsd || 0).toFixed(6)),
    summary: truncate(member.summary || '', 1200),
    runId: member.runId || null,
    dependsOn: member.dependsOn || [],
  }));
}

/* ------------------------------------------------------------------ */
/* 子运行执行                                                          */
/* ------------------------------------------------------------------ */

async function executeMember({
  member,
  parentRun,
  parentEmit,
  profile,
  settings,
  control,
  plan,
  input,
  memoryText,
  dependencySummaries,
} = {}) {
  const startedAt = Date.now();
  const roleLabel = ROLE_LABELS[member.role] || member.role;
  member.status = 'running';
  emitSafe(parentEmit, 'agent.status', { agentId: member.id, status: 'running', note: `${roleLabel} 开始执行` });

  const childRunId = newId('run');
  const childRun = db.collection(COLLECTIONS.runs).insert({
    id: childRunId,
    sessionId: parentRun.sessionId,
    parentRunId: parentRun.id,
    depth: (Number(parentRun.depth) || 0) + 1,
    mode: 'single',
    profile,
    input: member.task,
    status: 'running',
    plan: {
      summary: `子代理任务：${truncate(member.task, 100)}`,
      complexity: 'low',
      needsRetrieval: false,
      needsTools: true,
      needsClarification: false,
      clarifyQuestion: '',
      steps: [
        {
          id: 's1',
          title: `${roleLabel}任务`,
          detail: member.task,
          tools: [],
          status: 'pending',
        },
      ],
    },
    route: {
      planner: { providerId: member.providerId, modelId: member.modelId },
      executor: null,
      composer: null,
      fallbacks: [],
    },
    team: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: 0,
    error: null,
  });
  member.runId = childRunId;

  const childChannel = createRunChannel(childRunId);
  childChannel.emit('run.started', {
    runId: childRunId,
    sessionId: parentRun.sessionId,
    input: member.task,
    mode: 'single',
    parentRunId: parentRun.id,
  });
  childChannel.emit('status', { phase: 'executing', label: `AI 团队成员 ${roleLabel} 执行中` });

  const memberEmit = (type, data) => childChannel.emit(type, data);
  let memberToolCtx = null;
  try {
    memberToolCtx = buildToolContext({
      run: childRun,
      sessionId: parentRun.sessionId,
      channel: childChannel,
      emit: memberEmit,
      profile,
      settings,
      control,
      depth: childRun.depth,
      rootRunId: parentRun.rootRunId || parentRun.id,
      agentId: member.id,
    });

    const template = getActiveContent('team.member') || '你是 AI 团队中的一名专家子代理，只负责完成分配给你的任务。';
    const memberPrompt = template
      .replace(/\{\{task\}\}/g, member.task)
      .replace(/\{\{role\}\}/g, `${member.role}（${roleLabel}）`);
    const contextNote = [
      ROLE_DUTIES[member.role] || '',
      dependencySummaries ? `\n依赖代理的产出（可直接使用）：\n${dependencySummaries}` : '',
      '\n注意：你是子代理，工具集受限；高风险操作会等待人工批准。不要输出与本任务无关的内容，完成后给出简洁结论。',
    ]
      .filter(Boolean)
      .join('\n');

    const stepResult = await executeStep({
      step: { id: 's1', title: `${roleLabel}任务`, detail: member.task },
      index: 0,
      total: 1,
      run: childRun,
      plan: childRun.plan,
      userGoal: input,
      profile,
      settings,
      control,
      channel: childChannel,
      emit: memberEmit,
      toolCtx: memberToolCtx,
      memoryText,
      evidence: [],
      stepSummaries: [],
      history: [],
      systemPrompt: memberPrompt,
      contextNote,
      modelOverride: { providerId: member.providerId, modelId: member.modelId },
    });

    member.status = 'done';
    member.summary = truncate(stepResult.summary, 1600);
    member.tokens = stepResult.usage?.totalTokens || 0;
    member.costUsd = stepResult.usage?.costUsd || 0;
    const messageId = newId('msg');
    db.collection(COLLECTIONS.messages).insert({
      id: messageId,
      sessionId: parentRun.sessionId,
      runId: childRunId,
      role: 'assistant',
      content: member.summary,
      citations: [],
      ui: null,
      meta: { agentId: member.id, role: member.role, childRun: true },
      route: stepResult.route
        ? { providerId: stepResult.route.providerId, modelId: stepResult.route.modelId, fallback: stepResult.route.fallback }
        : null,
      usage: stepResult.usage || null,
      confidence: 0.6,
      createdAt: new Date().toISOString(),
    });
    db.collection(COLLECTIONS.runs).update(childRunId, {
      status: 'done',
      messageId,
      plan: {
        ...childRun.plan,
        steps: childRun.plan.steps.map((step) => ({ ...step, status: 'done', result: member.summary })),
      },
      usage: stepResult.usage || null,
      route: {
        ...childRun.route,
        executor: stepResult.route
          ? { providerId: stepResult.route.providerId, modelId: stepResult.route.modelId, fallback: stepResult.route.fallback }
          : null,
      },
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    });
    childChannel.emit('message.done', {
      messageId,
      content: member.summary,
      confidence: 0.6,
      confidenceNote: '子代理执行结论（非最终回答）',
      usage: stepResult.usage || emptyUsage(),
      route: stepResult.route
        ? { providerId: stepResult.route.providerId, modelId: stepResult.route.modelId, fallback: stepResult.route.fallback }
        : null,
      citations: [],
    });
    childChannel.emit('run.done', {
      status: 'done',
      durationMs: Date.now() - startedAt,
      usage: stepResult.usage || emptyUsage(),
      messageId,
    });

    emitSafe(parentEmit, 'agent.message', { agentId: member.id, text: truncate(member.summary, 500) });
    emitSafe(parentEmit, 'agent.status', { agentId: member.id, status: 'done', note: `${roleLabel}完成` });
    emitSafe(parentEmit, 'agent.done', {
      agentId: member.id,
      status: 'done',
      summary: truncate(member.summary, 1200),
      tokens: member.tokens,
      costUsd: Number(member.costUsd.toFixed(6)),
    });
    return {
      usage: stepResult.usage,
      evidence: stepResult.evidence,
      summary: member.summary,
      route: stepResult.route,
      citations: extractEvidenceCitations(stepResult.evidence),
    };
  } catch (err) {
    const cancelled = control?.cancelled || control?.timedOut;
    member.status = 'failed';
    member.summary = cancelled ? '运行已取消' : `执行失败：${shortError(err, 400)}`;
    db.collection(COLLECTIONS.runs).update(childRunId, {
      status: cancelled ? 'cancelled' : 'failed',
      error: member.summary,
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    });
    childChannel.emit('run.error', { message: member.summary, code: cancelled ? 'cancelled' : 'agent_failed' });
    childChannel.emit('run.done', {
      status: cancelled ? 'cancelled' : 'failed',
      durationMs: Date.now() - startedAt,
      usage: emptyUsage(),
    });
    emitSafe(parentEmit, 'agent.status', { agentId: member.id, status: 'failed', note: member.summary });
    emitSafe(parentEmit, 'agent.done', {
      agentId: member.id,
      status: 'failed',
      summary: member.summary,
      tokens: member.tokens || 0,
      costUsd: Number((member.costUsd || 0).toFixed(6)),
    });
    if (cancelled) throw err;
    return { usage: null, evidence: [], summary: member.summary, route: null, citations: [] };
  } finally {
    if (memberToolCtx) memberToolCtx.control = null;
  }
}

function extractEvidenceCitations(evidence = []) {
  const citations = [];
  for (const item of evidence) {
    if (item.tool !== 'knowledge_search' || !Array.isArray(item.data)) continue;
    for (const result of item.data) {
      citations.push({
        id: result.id,
        docId: result.docId,
        collectionId: result.collectionId,
        title: result.title,
        text: truncate(result.text || '', 800),
        score: result.score,
      });
    }
  }
  return citations;
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

/**
 * 执行团队模式。
 * @returns {Promise<{team:object, members:Array, evidence:Array, citations:Array, usage:object,
 *   summaries:Array, analysis:string, synthesisHint:string, route:object|null}>}
 */
export async function executeTeamRun({
  run,
  plan,
  input = '',
  profile = config.defaultProfile,
  settings = null,
  control = null,
  channel = null,
  emit = null,
  history = [],
  memoryText = '',
} = {}) {
  const usage = emptyUsage();
  const startedAt = Date.now();
  let analysis = '';
  let synthesisHint = '';
  let supervisorRoute = null;

  // 1) 总控拆解
  const supervisorPrompt = getActiveContent('team.supervisor') || '你是 AI 团队总控，把用户目标拆解并派发给子代理。只输出 JSON。';
  const availableModels = (() => {
    try {
      return roleChain('subagent', profile).map((candidate) => `${candidate.providerId}:${candidate.modelId}`);
    } catch {
      return [];
    }
  })();
  let parsed = null;
  try {
    const { result, route } = await runRoleChat({
      role: 'planner',
      profile,
      messages: [
        { role: 'system', content: supervisorPrompt },
        {
          role: 'user',
          content: JSON.stringify({
            goal: truncate(input, 2000),
            plan: (plan?.steps || []).map((step) => ({ title: step.title, detail: truncate(step.detail, 300) })),
            needsRetrieval: Boolean(plan?.needsRetrieval),
            availableModels,
            maxAgents: MAX_MEMBERS,
            history: (history || []).slice(-4).map((m) => ({ role: m.role, content: truncate(m.content, 400) })),
          }),
        },
      ],
      purpose: 'team',
      runId: run?.id || null,
      signal: control?.controller?.signal || null,
      emit,
      temperature: 0.3,
      maxTokens: 2000,
      timeoutMs: 120000,
    });
    addUsage(usage, result.usage, result.costUsd);
    supervisorRoute = route;
    parsed = parseJsonLoose(result.content);
    analysis = String(parsed?.analysis || '').slice(0, 1200);
    synthesisHint = String(parsed?.synthesisHint || '').slice(0, 800);
  } catch (err) {
    if (control?.cancelled || control?.timedOut) throw err;
    console.warn(`[team] 总控拆解失败，使用兜底编排: ${err.message}`);
  }

  // 2) 归一化编排 + 创建成员
  const assignments = normalizeAssignments(parsed, plan, input);
  const members = assignments.map((assignment) => {
    const model = resolveMemberModel(assignment.model, profile);
    return {
      id: assignment.id,
      role: assignment.role,
      providerId: model.providerId,
      modelId: model.modelId,
      task: assignment.task,
      dependsOn: assignment.dependsOn || [],
      status: 'pending',
      tokens: 0,
      costUsd: 0,
      summary: '',
      runId: null,
    };
  });

  const teamState = {
    analysis: analysis || '总控未返回分析，系统按计划步骤自动编排',
    synthesisHint: synthesisHint || '汇总各成员结论，给出统一、可执行的最终回答',
    members: publicMembers(members),
  };
  persistTeam(run.id, teamState);
  for (const member of members) {
    emitSafe(emit, 'agent.spawn', {
      agentId: member.id,
      role: member.role,
      providerId: member.providerId,
      modelId: member.modelId,
      task: member.task,
      dependsOn: member.dependsOn || [],
    });
  }

  // 3) 按依赖波次执行
  const evidence = [];
  const citations = [];
  const summaries = [];
  const done = new Set();
  const failed = new Set();
  let remaining = members.slice();

  while (remaining.length) {
    throwIfAborted(control);
    let ready = remaining.filter((member) => (member.dependsOn || []).every((dep) => done.has(dep) || failed.has(dep)));
    if (!ready.length) {
      // 依赖成环或前序失败导致无就绪项：退化为顺序执行剩余成员
      ready = remaining.slice(0, 1);
    }
    remaining = remaining.filter((member) => !ready.includes(member));

    const results = await Promise.all(
      ready.map(async (member) => {
        const dependencySummaries = (member.dependsOn || [])
          .map((dep) => members.find((item) => item.id === dep))
          .filter(Boolean)
          .map((dep) => `- ${dep.id}（${ROLE_LABELS[dep.role] || dep.role}）：${truncate(dep.summary || '（无产出）', 900)}`)
          .join('\n');
        try {
          const result = await executeMember({
            member,
            parentRun: run,
            parentEmit: emit,
            profile,
            settings,
            control,
            plan,
            input,
            memoryText,
            dependencySummaries,
          });
          return { member, result };
        } catch (err) {
          return { member, error: err };
        }
      })
    );

    for (const { member, result, error } of results) {
      if (error) throw error;
      if (member.status === 'done') {
        done.add(member.id);
        if (result?.usage) addUsage(usage, result.usage, result.usage.costUsd || 0);
        evidence.push(...(result?.evidence || []));
        citations.push(...(result?.citations || []));
        summaries.push({
          stepId: member.id,
          title: `${ROLE_LABELS[member.role] || member.role}：${truncate(member.task, 50)}`,
          summary: member.summary,
        });
      } else {
        failed.add(member.id);
        summaries.push({
          stepId: member.id,
          title: `${ROLE_LABELS[member.role] || member.role}：${truncate(member.task, 50)}`,
          summary: `失败：${member.summary}`,
        });
      }
    }

    teamState.members = publicMembers(members);
    persistTeam(run.id, teamState);
  }

  const uniqueCitations = uniqueBy(citations.filter((c) => c && c.id), (item) => item.id).slice(0, 10);
  return {
    team: { ...teamState, members: publicMembers(members) },
    members: publicMembers(members),
    evidence,
    citations: uniqueCitations,
    usage,
    summaries,
    analysis: teamState.analysis,
    synthesisHint: teamState.synthesisHint,
    route: supervisorRoute,
    durationMs: Date.now() - startedAt,
  };
}

/* ------------------------------------------------------------------ */
/* 嵌套 spawn_agent 工具支持                                           */
/* ------------------------------------------------------------------ */

/**
 * spawn_agent 工具实现：从当前 run 派生一个子代理并同步等待其结论。
 * @param {object} parentCtx 工具上下文（toolCtx）
 */
export async function runNestedAgent(parentCtx = {}, { task, role = 'researcher' } = {}) {
  const parentRun = parentCtx.run || (parentCtx.runId ? db.collection(COLLECTIONS.runs).get(parentCtx.runId) : null);
  const parentDepth = Number(parentRun?.depth) || 0;
  if (parentDepth >= MAX_DEPTH) {
    return { ok: false, error: `已达到最大子代理层级（depth ≤ ${MAX_DEPTH}），请直接完成剩余工作` };
  }
  const rootRunId = parentCtx.rootRunId || parentRun?.rootRunId || parentRun?.id || parentCtx.runId || 'unknown';
  if (counterOf(rootRunId) >= MAX_CHILDREN_PER_ROOT) {
    return { ok: false, error: `本次运行已创建 ${MAX_CHILDREN_PER_ROOT} 个子代理（上限 ${MAX_CHILDREN_PER_ROOT}），请直接完成剩余工作` };
  }
  const normalizedRole = VALID_ROLES.has(role) ? role : 'researcher';
  const taskText = String(task || '').trim();
  if (!taskText) return { ok: false, error: 'task 不能为空' };
  bumpChildCounter(rootRunId);

  const startedAt = Date.now();
  const agentId = newId('agt');
  const childRunId = newId('run');
  const parentProfile = parentCtx.profile || config.defaultProfile;
  const memberModel = resolveMemberModel(null, parentProfile);

  const childRun = db.collection(COLLECTIONS.runs).insert({
    id: childRunId,
    sessionId: parentRun?.sessionId || parentCtx.sessionId || null,
    parentRunId: parentRun?.id || parentCtx.runId || null,
    depth: parentDepth + 1,
    mode: 'single',
    profile: parentProfile,
    input: taskText,
    status: 'running',
    plan: {
      summary: `子代理任务：${truncate(taskText, 100)}`,
      complexity: 'low',
      needsRetrieval: false,
      needsTools: true,
      steps: [{ id: 's1', title: `${ROLE_LABELS[normalizedRole]}任务`, detail: taskText, tools: [], status: 'pending' }],
    },
    route: {
      planner: { providerId: memberModel.providerId, modelId: memberModel.modelId },
      executor: null,
      composer: null,
      fallbacks: [],
    },
    team: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: 0,
    error: null,
  });

  const childChannel = createRunChannel(childRunId);
  childChannel.emit('run.started', {
    runId: childRunId,
    sessionId: parentRun?.sessionId || parentCtx.sessionId || null,
    input: taskText,
    mode: 'single',
    parentRunId: parentRun?.id || null,
  });
  childChannel.emit('status', { phase: 'executing', label: `子代理 ${ROLE_LABELS[normalizedRole]} 执行中` });

  emitSafe(parentCtx.emit, 'agent.spawn', {
    agentId,
    role: normalizedRole,
    providerId: memberModel.providerId,
    modelId: memberModel.modelId,
    task: taskText,
    dependsOn: [],
  });
  emitSafe(parentCtx.emit, 'agent.status', { agentId, status: 'running', note: '子代理开始执行' });

  const childEmit = (type, data) => childChannel.emit(type, data);
  try {
    const memberCtx = buildToolContext({
      run: childRun,
      sessionId: childRun.sessionId,
      channel: childChannel,
      emit: childEmit,
      profile: parentProfile,
      settings: parentCtx.settings,
      control: parentCtx.control,
      depth: childRun.depth,
      rootRunId,
      agentId,
    });
    const template = getActiveContent('team.member') || '你是 AI 团队中的一名专家子代理，只负责完成分配给你的任务。';
    const systemPrompt = template
      .replace(/\{\{task\}\}/g, taskText)
      .replace(/\{\{role\}\}/g, `${normalizedRole}（${ROLE_LABELS[normalizedRole]}）`);
    const stepResult = await executeStep({
      step: { id: 's1', title: `${ROLE_LABELS[normalizedRole]}任务`, detail: taskText },
      index: 0,
      total: 1,
      run: childRun,
      plan: childRun.plan,
      userGoal: taskText,
      profile: parentProfile,
      settings: parentCtx.settings,
      control: parentCtx.control,
      channel: childChannel,
      emit: childEmit,
      toolCtx: memberCtx,
      memoryText: '',
      evidence: [],
      stepSummaries: [],
      history: [],
      systemPrompt,
      contextNote: `${ROLE_DUTIES[normalizedRole] || ''}\n你是子代理，工具集受限；高风险操作需人工批准。`,
      modelOverride: { providerId: memberModel.providerId, modelId: memberModel.modelId },
    });

    const messageId = newId('msg');
    db.collection(COLLECTIONS.messages).insert({
      id: messageId,
      sessionId: childRun.sessionId,
      runId: childRunId,
      role: 'assistant',
      content: stepResult.summary,
      citations: [],
      ui: null,
      meta: { agentId, role: normalizedRole, childRun: true },
      route: stepResult.route
        ? { providerId: stepResult.route.providerId, modelId: stepResult.route.modelId, fallback: stepResult.route.fallback }
        : null,
      usage: stepResult.usage || null,
      confidence: 0.6,
      createdAt: new Date().toISOString(),
    });
    db.collection(COLLECTIONS.runs).update(childRunId, {
      status: 'done',
      messageId,
      plan: {
        ...childRun.plan,
        steps: childRun.plan.steps.map((step) => ({ ...step, status: 'done', result: stepResult.summary })),
      },
      usage: stepResult.usage || null,
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    });
    childChannel.emit('message.done', {
      messageId,
      content: stepResult.summary,
      confidence: 0.6,
      confidenceNote: '子代理执行结论（非最终回答）',
      usage: stepResult.usage || emptyUsage(),
      route: null,
      citations: [],
    });
    childChannel.emit('run.done', {
      status: 'done',
      durationMs: Date.now() - startedAt,
      usage: stepResult.usage || emptyUsage(),
      messageId,
    });

    const summary = truncate(stepResult.summary, 1600);
    emitSafe(parentCtx.emit, 'agent.message', { agentId, text: truncate(summary, 500) });
    emitSafe(parentCtx.emit, 'agent.status', { agentId, status: 'done', note: '子代理完成' });
    emitSafe(parentCtx.emit, 'agent.done', {
      agentId,
      status: 'done',
      summary,
      tokens: stepResult.usage?.totalTokens || 0,
      costUsd: Number((stepResult.usage?.costUsd || 0).toFixed(6)),
    });
    return {
      ok: true,
      agentId,
      runId: childRunId,
      role: normalizedRole,
      summary,
      tokens: stepResult.usage?.totalTokens || 0,
      costUsd: Number((stepResult.usage?.costUsd || 0).toFixed(6)),
    };
  } catch (err) {
    const message = parentCtx.control?.cancelled ? '子代理运行已取消' : `子代理执行失败：${shortError(err, 400)}`;
    db.collection(COLLECTIONS.runs).update(childRunId, {
      status: parentCtx.control?.cancelled ? 'cancelled' : 'failed',
      error: message,
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    });
    childChannel.emit('run.error', { message, code: 'agent_failed' });
    childChannel.emit('run.done', { status: 'failed', durationMs: Date.now() - startedAt, usage: emptyUsage() });
    emitSafe(parentCtx.emit, 'agent.status', { agentId, status: 'failed', note: message });
    emitSafe(parentCtx.emit, 'agent.done', { agentId, status: 'failed', summary: message, tokens: 0, costUsd: 0 });
    return { ok: false, agentId, runId: childRunId, error: message };
  }
}
