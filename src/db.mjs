/**
 * db.mjs — 进程级单例 store。所有模块从这里取集合，保证同一份内存状态。
 */
import { openStore } from './store.mjs';
import { config } from './config.mjs';

export const db = openStore(config.dataDir);

// 常用集合名（统一在此声明，避免拼写漂移）
export const COLLECTIONS = {
  sessions: 'sessions',
  runs: 'runs',
  messages: 'messages',
  traces: 'traces',
  llmCalls: 'llm_calls',
  toolCalls: 'tool_calls',
  audit: 'audit',
  collections: 'kb_collections',
  documents: 'kb_documents',
  chunks: 'kb_chunks',
  memories: 'memories',
  evalCases: 'eval_cases',
  evalRuns: 'eval_runs',
  feedback: 'feedback',
  prompts: 'prompts',
  settings: 'settings',
  tools: 'custom_tools',
  uploads: 'uploads',
  devices: 'devices',
  events: 'system_events',
  usage: 'usage',
};
