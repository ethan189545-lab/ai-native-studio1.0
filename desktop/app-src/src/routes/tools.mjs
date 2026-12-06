/**
 * routes/tools.mjs — 自定义扩展工具管理（T2 平台层；T1 读取 enabled 工具合并进 Agent 工具表）。
 *
 * GET    /api/tools
 * POST   /api/tools                 {name,description,params,type,config,risk?,enabled?}
 * PATCH  /api/tools/:id
 * DELETE /api/tools/:id
 * POST   /api/tools/:id/test        {args?} -> {ok,result,latencyMs,error?}
 *
 * 说明：命令类工具为高风险能力，测试接口对应前端"明确按钮"；生产使用由 T1 审批流控制。
 */
import {
  listTools,
  createTool,
  updateTool,
  deleteTool,
  getTool,
  executeTool,
} from '../platform/custom-tools.mjs';

export default function register(api) {
  api.get('/api/tools', async () => listTools());

  api.post('/api/tools', async (ctx) => createTool(ctx.body || {}));

  api.patch('/api/tools/:id', async (ctx) => updateTool(ctx.params.id, ctx.body || {}));

  api.delete('/api/tools/:id', async (ctx) => deleteTool(ctx.params.id));

  api.post('/api/tools/:id/test', async (ctx) => {
    const tool = getTool(ctx.params.id);
    const args = ctx.body && typeof ctx.body === 'object' ? ctx.body.args || {} : {};
    return executeTool(tool, args);
  });
}
