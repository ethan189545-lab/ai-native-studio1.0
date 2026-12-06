/**
 * settings.mjs — 应用设置单例（审批策略、路由档位、安全开关等）。
 * T1/T2/T5 共享；HTTP 路由由 platform 模块提供。
 */
import { db, COLLECTIONS } from './db.mjs';

export const SETTINGS_ID = 'app';

export const DEFAULT_SETTINGS = {
  id: SETTINGS_ID,
  routingProfile: 'balanced',
  approvalMode: 'risk', // risk = 高风险才审批；always = 所有工具都要审批；never = 全自动
  allowShell: true,
  allowFileWrite: true,
  autoMemory: true,
  showReasoning: true,
  defaultMode: 'single', // single | team（AI 控制 AI）
  guardrails: {
    injectionScan: true,
    redaction: true,
    piiMask: false,
    citationRequired: true,
  },
  toolTimeoutMs: 45000,
  retentionDays: 30,
  updatedAt: null,
};

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

export function getSettings() {
  const col = db.collection(COLLECTIONS.settings);
  let current = col.get(SETTINGS_ID);
  if (!current) current = col.insert(clone(DEFAULT_SETTINGS));
  return current;
}

export function updateSettings(patch = {}) {
  const col = db.collection(COLLECTIONS.settings);
  const current = { ...getSettings(), ...patch, id: SETTINGS_ID, updatedAt: new Date().toISOString() };
  current.guardrails = { ...DEFAULT_SETTINGS.guardrails, ...(getSettings().guardrails || {}), ...(patch.guardrails || {}) };
  return col.update(SETTINGS_ID, current) || current;
}

/** 风险 -> 是否需要审批 */
export function needsApproval(risk, approvalMode = getSettings().approvalMode) {
  if (approvalMode === 'never') return false;
  if (approvalMode === 'always') return risk !== 'read';
  return risk === 'medium' || risk === 'high';
}
