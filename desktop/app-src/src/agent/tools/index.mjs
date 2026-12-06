/**
 * tools/index.mjs — 工具注册表（契约 §5.4）。
 *
 * 职责：内置工具 + 手机工具 + 自定义工具合并；按运行上下文（主 Agent / 子代理 / 深度）裁剪工具集；
 * 把工具定义转换成 OpenAI function calling schema。
 */
import { getSettings, needsApproval } from '../../settings.mjs';
import { builtinTools } from './builtin.mjs';
import { phoneTools } from './phone.mjs';
import { extendedTools } from './extended.mjs';
import { loadCustomTools } from './custom.mjs';

const PHONE_ALL = new Set(['phone_devices', 'phone_screenshot', 'phone_info', 'phone_tap', 'phone_swipe', 'phone_text', 'phone_key', 'phone_open_app']);
const READ_ONLY_PHONE = new Set(['phone_devices', 'phone_screenshot', 'phone_info']);

/** 子代理（depth>=1）允许的工具：只读 + 可审批写入/动作 */
const SUBAGENT_ALLOWED = new Set([
  'knowledge_search',
  'read_file',
  'list_dir',
  'write_file',
  'http_fetch',
  'generate_image',
  'memory_save',
  'web_search',
  'local_system_info',
  'ssh_list_hosts',
  'notify_user',
  ...PHONE_ALL,
  'spawn_agent',
]);

/** 深度 2（第三代代理）只允许只读工具 */
const DEEP_READ_ONLY = new Set([
  'knowledge_search',
  'read_file',
  'list_dir',
  'web_search',
  'local_system_info',
  'ssh_list_hosts',
  ...READ_ONLY_PHONE,
]);

/** 构建工具运行上下文 */
export function buildToolContext({
  run,
  sessionId,
  channel,
  emit,
  profile,
  settings,
  control,
  depth = 0,
  rootRunId = null,
  agentId = null,
  attachments = [],
} = {}) {
  const ctx = {
    runId: run?.id || null,
    sessionId: sessionId || run?.sessionId || null,
    run: run || null,
    channel: channel || null,
    emit: typeof emit === 'function' ? emit : (type, data) => channel?.emit?.(type, data),
    profile: profile || getSettings().routingProfile,
    settings: settings || getSettings(),
    control: control || null,
    depth: Number(depth) || 0,
    rootRunId: rootRunId || run?.id || null,
    agentId: agentId || null,
    attachments: attachments || [],
    customTools: [],
    tools: [],
  };
  try {
    ctx.customTools = loadCustomTools();
  } catch (err) {
    console.warn(`[tools] 自定义工具加载失败: ${err.message}`);
    ctx.customTools = [];
  }
  ctx.tools = listToolsForContext(ctx);
  return ctx;
}

/** 根据上下文返回可用工具实例数组 */
export function listToolsForContext(ctx = {}) {
  const settings = ctx.settings || getSettings();
  const depth = Number(ctx.depth) || 0;
  const all = [...builtinTools, ...phoneTools, ...extendedTools, ...(ctx.customTools || [])];
  const nameToTool = new Map();
  for (const tool of all) nameToTool.set(tool.name, tool);

  const result = [];
  for (const tool of all) {
    if (tool.name === 'run_command' && settings.allowShell === false) continue;
    if (tool.name === 'write_file' && settings.allowFileWrite === false) continue;
    if (depth >= 1 && !SUBAGENT_ALLOWED.has(tool.name)) continue;
    if (depth >= 2 && !DEEP_READ_ONLY.has(tool.name)) continue;
    if (depth >= 2 && tool.name === 'spawn_agent') continue;
    result.push(tool);
  }
  return result;
}

/** 转换为 OpenAI tools 格式 */
export function toOpenAITools(tools = []) {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || tool.name,
      parameters: tool.params || { type: 'object', properties: {} },
    },
  }));
}

export function findTool(tools = [], name) {
  return tools.find((tool) => tool.name === name) || null;
}

/** 工具风险是否需要人工审批（read 永不审批；高风险按设置） */
export function toolNeedsApproval(tool, settings = getSettings()) {
  if (!tool) return false;
  if (tool.risk === 'read') return false;
  return needsApproval(tool.risk, settings.approvalMode);
}

export function toolTitle(tool) {
  return tool?.title || tool?.name || '工具';
}

export function toolRisk(tool) {
  return tool?.risk || 'low';
}

export { loadCustomTools };
