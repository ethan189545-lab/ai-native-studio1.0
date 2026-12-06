/**
 * routes/machine.mjs — 本机 + 云电脑/远程主机（SSH）接口（T7，契约 CONTRACT2 §3）。
 *
 * GET    /api/machine/local            → 本机实时信息（CPU/内存/磁盘/进程/ADB）
 * GET    /api/machine/hosts            → 远程主机数组（脱敏）
 * POST   /api/machine/hosts            → 新增远程主机 {name,host,port?,user,keyPath?}
 * DELETE /api/machine/hosts/:id        → 删除远程主机
 * POST   /api/machine/hosts/:id/test   → 测试 SSH 连通性
 * POST   /api/machine/hosts/:id/exec   → 在远程主机执行命令 {command}
 * GET    /api/machine/status           → ssh.exe 探测结果 + 主机数量概览
 */
import { appendAudit } from '../audit.mjs';
import { badRequest } from '../platform/errors.mjs';
import { getLocalInfo } from '../machine/local.mjs';
import { addHost, execRemote, getSshInfo, listHosts, removeHost, testHost } from '../machine/ssh.mjs';

export default function register(api) {
  api.get('/api/machine/local', async () => getLocalInfo());

  api.get('/api/machine/hosts', async () => listHosts());

  api.get('/api/machine/status', async () => getSshInfo());

  api.post('/api/machine/hosts', async (ctx) => addHost(ctx.body || {}));

  api.delete('/api/machine/hosts/:id', async (ctx) => removeHost(ctx.params.id));

  api.post('/api/machine/hosts/:id/test', async (ctx) => testHost(ctx.params.id));

  api.post('/api/machine/hosts/:id/exec', async (ctx) => {
    const command = String(ctx.body?.command || '');
    if (!command.trim()) throw badRequest('command 不能为空');
    const result = await execRemote(ctx.params.id, command);
    try {
      appendAudit({
        actor: 'user',
        action: 'ssh.exec',
        target: `remote_host:${ctx.params.id}`,
        detail: `远程执行命令（${result.ok ? '成功' : '失败'}，退出码 ${result.exitCode}）：${command.slice(0, 200)}`,
        risk: 'high',
        meta: {
          hostId: ctx.params.id,
          exitCode: result.exitCode,
          latencyMs: result.latencyMs,
          stdoutBytes: Buffer.byteLength(result.stdout || ''),
          stderrBytes: Buffer.byteLength(result.stderr || ''),
        },
      });
    } catch {
      /* 审计失败不影响命令结果 */
    }
    return result;
  });
}
