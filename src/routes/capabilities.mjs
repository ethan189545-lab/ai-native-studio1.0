/**
 * routes/capabilities.mjs — 能力矩阵（T2 平台层）。
 *
 * GET /api/capabilities -> {blocks, summary, stats:{runs,llmCalls,costUsd,evals}}
 *
 * blocks 来自 src/capabilities.data.mjs（静态能力定义），stats 为实时统计：
 * 运行数、模型调用数、累计成本、评测数，以及审计链状态、反馈数、提示词数等。
 */
import { CAPABILITY_BLOCKS, CAPABILITY_SUMMARY } from '../capabilities.data.mjs';
import { db, COLLECTIONS } from '../db.mjs';
import { verifyAuditChain } from '../audit.mjs';
import { getSettings } from '../settings.mjs';
import { totalCostUsd } from '../platform/metrics.mjs';
import { roundTo } from '../platform/errors.mjs';

const ESSENCES = [
  {
    id: 'intelligence',
    title: '智能内生',
    desc: '模型是系统的核心逻辑单元，而非外挂功能：按角色路由、失败降级、成本记录。',
    blockIds: ['A', 'B'],
  },
  {
    id: 'flywheel',
    title: '数据飞轮',
    desc: '每次使用沉淀 run / trace / 工具调用 / 反馈 / 评测，反馈驱动提示词迭代。',
    blockIds: ['D'],
  },
  {
    id: 'collaboration',
    title: '人机协同',
    desc: '高风险动作先审批、超时自动拒绝；AI 团队可多代理分工并由人最终把关。',
    blockIds: ['C'],
  },
  {
    id: 'evolution',
    title: '持续进化',
    desc: '评测 + 提示词版本管理 + 负反馈优化草案，形成可度量的自我改进闭环。',
    blockIds: ['D', 'F'],
  },
  {
    id: 'trust',
    title: '可信底座',
    desc: '不确定性表达、引用溯源、权限分级、哈希链审计、密钥脱敏与路径沙箱。',
    blockIds: ['E'],
  },
];

export default function register(api) {
  api.get('/api/capabilities', async () => {
    const runs = db.collection(COLLECTIONS.runs).all();
    const llmCalls = db.collection(COLLECTIONS.llmCalls).all();
    const toolCalls = db.collection(COLLECTIONS.toolCalls).count();
    const evalRuns = db.collection(COLLECTIONS.evalRuns).all();
    const evalCases = db.collection(COLLECTIONS.evalCases).count();
    const feedback = db.collection(COLLECTIONS.feedback).all();
    const prompts = db.collection(COLLECTIONS.prompts).count();
    const customTools = db.collection(COLLECTIONS.tools).count();
    const chain = verifyAuditChain();
    const doneRuns = runs.filter((r) => r.status === 'done').length;
    const summary = {
      ...CAPABILITY_SUMMARY,
      completionRate: CAPABILITY_SUMMARY.total
        ? roundTo(CAPABILITY_SUMMARY.done / CAPABILITY_SUMMARY.total, 4)
        : 0,
    };
    const usage = evalRuns.reduce(
      (acc, run) => ({
        tokens: acc.tokens + (run.usage?.totalTokens || 0),
      }),
      { tokens: 0 },
    );
    return {
      blocks: CAPABILITY_BLOCKS,
      summary,
      stats: {
        runs: runs.length,
        doneRuns,
        llmCalls: llmCalls.length,
        toolCalls,
        costUsd: totalCostUsd(),
        evals: evalRuns.length,
        evalCases,
        evalTokens: usage.tokens,
        feedback: feedback.length,
        negativeFeedback: feedback.filter((f) => f.rating === 'down' || f.rating === 'correction').length,
        prompts,
        customTools,
        auditOk: Boolean(chain.ok),
        auditCount: chain.count ?? 0,
        routingProfile: getSettings().routingProfile,
      },
      essences: ESSENCES,
      generatedAt: new Date().toISOString(),
    };
  });
}
