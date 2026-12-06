/**
 * routes/approvals.mjs — 审批相关路由（契约 §4 T1 / §5.5）。
 *
 * GET  /api/approvals/pending       待审批列表（所有运行）
 * POST /api/runs/:id/approve        {approvalId, decision:'approve'|'deny', note?}
 */
import { db, COLLECTIONS } from '../db.mjs';
import { listPendingApprovals, getPendingApproval, resolveApproval } from '../agent/approvals.mjs';

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export default function register(api) {
  api.get('/api/approvals/pending', async () => listPendingApprovals());

  api.post('/api/runs/:id/approve', async (ctx) => {
    const run = db.collection(COLLECTIONS.runs).get(ctx.params.id);
    if (!run) throw badRequest('运行不存在', 404);
    const body = ctx.body || {};
    const approvalId = String(body.approvalId || '').trim();
    if (!approvalId) throw badRequest('缺少 approvalId');
    const decision = body.decision === 'deny' ? 'deny' : body.decision === 'approve' ? 'approve' : null;
    if (!decision) throw badRequest("decision 只能是 approve 或 deny");
    const pending = getPendingApproval(approvalId);
    if (!pending) throw badRequest('审批请求不存在或已处理', 404);
    if (pending.runId !== ctx.params.id) throw badRequest('审批请求不属于该运行');

    const result = resolveApproval({
      approvalId,
      decision,
      note: String(body.note || '').slice(0, 500),
      actor: 'user',
    });
    if (!result.ok) throw badRequest(result.error || '审批处理失败', 404);
    return { ok: true, approvalId, decision };
  });
}
