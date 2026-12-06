/**
 * approvals.mjs — 人机协同审批（契约 §5.5）。
 *
 * 流程：工具执行前 → requestApproval() 挂起（promise）→ 发 approval.required 事件
 *       → SSE 路由 POST /api/runs/:id/approve 调 resolveApproval() → 恢复执行
 *       → 超时（默认 120s）自动拒绝；run 取消时立即拒绝。
 *
 * 所有审批结论写入 traces(approval) 与哈希链审计。
 */
import { newId } from '../store.mjs';
import { appendAudit } from '../audit.mjs';
import { startTrace, endTrace } from './trace.mjs';
import { nowIso, shortError } from './util.mjs';

const DEFAULT_TIMEOUT_MS = 120000;

/** @type {Map<string, object>} approvalId -> pending entry */
const pending = new Map();

const TOOL_TITLES = {
  run_command: '执行本机命令',
  write_file: '写入文件',
  generate_image: '生成图片',
  spawn_agent: '创建子代理',
  phone_tap: '点击手机屏幕',
  phone_swipe: '滑动手机屏幕',
  phone_text: '手机输入文本',
  phone_key: '手机按键',
  phone_open_app: '打开手机应用',
  http_fetch: '发起网络请求',
};

function titleFor(tool) {
  if (TOOL_TITLES[tool]) return TOOL_TITLES[tool];
  return `调用工具 ${tool}`;
}

/** 全部待审批请求（供 GET /api/approvals/pending） */
export function listPendingApprovals() {
  return [...pending.values()].map((entry) => ({
    runId: entry.runId,
    approvalId: entry.approvalId,
    title: entry.title,
    tool: entry.tool,
    args: entry.args,
    risk: entry.risk,
    reason: entry.reason,
    createdAt: entry.createdAt,
    deadlineAt: entry.deadlineAt,
  }));
}

export function pendingApprovalsForRun(runId) {
  return listPendingApprovals().filter((item) => item.runId === runId);
}

export function getPendingApproval(approvalId) {
  return pending.get(approvalId) || null;
}

export function pendingApprovalCount() {
  return pending.size;
}

function sanitizeForTrace(args) {
  try {
    const text = JSON.stringify(args ?? {});
    if (text.length <= 3000) return args ?? {};
    return { preview: `${text.slice(0, 3000)}…` };
  } catch {
    return { preview: shortError(args) };
  }
}

/**
 * 请求人工审批。返回 Promise，resolve 为 {approved, decision, approvalId, note}。
 * @param {{
 *   runId:string, channel?:object|null, tool:string, args?:object, risk?:string,
 *   reason?:string, timeoutMs?:number, signal?:AbortSignal|null, meta?:object
 * }} options
 */
export function requestApproval({
  runId,
  channel = null,
  tool,
  args = {},
  risk = 'medium',
  reason = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal = null,
  meta = null,
} = {}) {
  if (!runId || !tool) {
    return Promise.resolve({ approved: false, decision: 'deny', approvalId: null, note: '审批请求参数缺失' });
  }
  if (signal?.aborted) {
    return Promise.resolve({ approved: false, decision: 'deny', approvalId: null, note: '运行已取消' });
  }

  const approvalId = newId('apr');
  const createdAt = nowIso();
  const waitMs = Math.max(5000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  const deadlineAt = new Date(Date.now() + waitMs).toISOString();
  const startedAt = Date.now();
  const title = titleFor(tool);
  const traceId = startTrace({
    runId,
    kind: 'approval',
    name: tool,
    meta: { approvalId, tool, risk, reason, args: sanitizeForTrace(args) },
  });

  return new Promise((resolve) => {
    let settled = false;

    const finalize = ({ decision, note = '', actor = 'user' }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      pending.delete(approvalId);
      const approved = decision === 'approve';
      const reasonText =
        decision === 'timeout' ? '审批超时，系统已自动拒绝' : approved ? '用户已批准' : note || '用户已拒绝';

      if (channel) {
        try {
          channel.emit('approval.resolved', { id: approvalId, decision, note: note || undefined });
        } catch (err) {
          console.warn(`[approval] 事件发送失败: ${err.message}`);
        }
      }

      try {
        appendAudit({
          actor,
          action: `approval.${decision}`,
          target: tool,
          detail: `${title}（风险 ${risk}）：${reasonText}${note && decision !== 'timeout' ? `（${note}）` : ''}`,
          risk: risk === 'read' ? 'low' : risk,
          runId,
          meta: { approvalId, tool, args: sanitizeForTrace(args), decision },
        });
      } catch (err) {
        console.warn(`[approval] 审计写入失败: ${err.message}`);
      }

      endTrace(traceId, {
        status: approved ? 'ok' : 'error',
        error: approved ? null : reasonText,
        meta: { approvalId, tool, risk, decision, note, args: sanitizeForTrace(args) },
      });

      resolve({ approved, decision, approvalId, note: reasonText });
    };

    const timer = setTimeout(() => {
      finalize({ decision: 'timeout', note: '审批超时，已自动拒绝', actor: 'system' });
    }, waitMs);
    timer.unref?.();

    const onAbort = () => {
      finalize({ decision: 'deny', note: '运行已取消，审批自动终止', actor: 'system' });
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    pending.set(approvalId, {
      approvalId,
      runId,
      title,
      tool,
      args: args || {},
      risk: risk || 'medium',
      reason: reason || '',
      createdAt,
      deadlineAt,
      meta,
      finalize,
    });

    if (channel) {
      try {
        channel.emit('approval.required', {
          id: approvalId,
          title,
          risk: risk || 'medium',
          tool,
          args: args || {},
          reason: reason || '',
          deadlineAt,
        });
      } catch (err) {
        console.warn(`[approval] 事件发送失败: ${err.message}`);
      }
    }
  });
}

/** HTTP 路由调用：批准/拒绝一条待审批请求 */
export function resolveApproval({ approvalId, decision = 'approve', note = '', actor = 'user' } = {}) {
  const entry = pending.get(approvalId);
  if (!entry) return { ok: false, error: '审批请求不存在或已处理' };
  const normalized = decision === 'approve' ? 'approve' : 'deny';
  entry.finalize({ decision: normalized, note, actor });
  return { ok: true, approvalId, decision: normalized };
}

/** run 结束时清理其残留审批（自动拒绝） */
export function cancelApprovalsForRun(runId, note = '运行已结束') {
  let count = 0;
  for (const entry of [...pending.values()]) {
    if (entry.runId === runId) {
      entry.finalize({ decision: 'deny', note, actor: 'system' });
      count += 1;
    }
  }
  return count;
}
