/**
 * routes/evals.mjs — 评测用例与评测运行（T2 平台层）。
 *
 * GET    /api/evals/cases
 * POST   /api/evals/cases          {name,input,expectedKeywords?,rubric?,tags?}
 * PATCH  /api/evals/cases/:id
 * DELETE /api/evals/cases/:id
 * POST   /api/evals/run            {caseIds?,providerId?,modelId?,profile?,promptKey?} -> {evalRunId}
 * GET    /api/evals/runs?limit=
 * GET    /api/evals/runs/:id
 */
import {
  listEvalCases,
  createEvalCase,
  updateEvalCase,
  deleteEvalCase,
  startEvalRun,
  listEvalRuns,
  getEvalRun,
} from '../platform/evals.mjs';

function parseLimit(raw, def = 50, max = 200) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

export default function register(api) {
  api.get('/api/evals/cases', async () => listEvalCases());

  api.post('/api/evals/cases', async (ctx) => createEvalCase(ctx.body || {}));

  api.patch('/api/evals/cases/:id', async (ctx) => updateEvalCase(ctx.params.id, ctx.body || {}));

  api.delete('/api/evals/cases/:id', async (ctx) => deleteEvalCase(ctx.params.id));

  api.post('/api/evals/run', async (ctx) => startEvalRun(ctx.body || {}));

  api.get('/api/evals/runs', async (ctx) => listEvalRuns(parseLimit(ctx.query.get('limit'))));

  api.get('/api/evals/runs/:id', async (ctx) => getEvalRun(ctx.params.id));
}
