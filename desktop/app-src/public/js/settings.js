/**
 * settings.js — 设置页（T4 / studio-ui）
 *
 * 功能：模型密钥状态（脱敏 + 受限说明 + .env 指引）、路由档位/审批策略/安全开关、工具权限、
 *      自定义工具 CRUD + 真实测试（/api/tools）、审计链状态与 JSONL 导出、关于/系统信息、演示数据说明。
 * 接口：GET/PATCH /api/settings、GET /api/models、GET /api/health、GET /api/system、
 *      GET/POST/PATCH/DELETE /api/tools、POST /api/tools/:id/test、GET /api/audit、GET /api/audit/export
 */
import {
  api,
  ensureCss,
  escapeHtml,
  icon,
  modal,
  confirmDialog,
  toast,
  ui,
  state,
} from './core.js';

const CSS = '/css/studio.css';
const APPROVAL_MODES = [
  { id: 'risk', label: '按风险审批', desc: '中高风险工具（写文件/命令/手机操作）需人工确认，只读自动执行' },
  { id: 'always', label: '全部审批', desc: '除只读外的所有工具调用都需要人工确认，最安全但最慢' },
  { id: 'never', label: '全自动', desc: '不暂停等待审批；仅建议在可信沙箱环境使用' },
];
const RISK_LABELS = { low: '低风险', medium: '中风险', high: '高风险' };
const RISK_TONE = { low: 'neutral', medium: 'warn', high: 'err' };

const s = {
  loading: true,
  error: null,
  settings: null,
  draft: null,
  dirty: false,
  saving: false,
  providers: [],
  models: [],
  system: null,
  health: null,
  tools: { loading: true, error: null, items: [] },
  audit: { loading: true, error: null, chain: null },
};

let rootEl = null;
let ctxRef = null;
let disposed = false;

/* ---------------- 通用 ---------------- */
function asList(value, ...keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function asObj(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function clone(v) {
  try {
    return JSON.parse(JSON.stringify(v));
  } catch {
    return { ...v };
  }
}

function fmtDate(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtUptime(sec) {
  const v = Number(sec) || 0;
  if (v < 60) return `${Math.round(v)} 秒`;
  if (v < 3600) return `${Math.floor(v / 60)} 分 ${Math.round(v % 60)} 秒`;
  if (v < 86400) return `${Math.floor(v / 3600)} 小时 ${Math.floor((v % 3600) / 60)} 分`;
  return `${Math.floor(v / 86400)} 天 ${Math.floor((v % 86400) / 3600)} 小时`;
}

/* ---------------- 加载 ---------------- */
async function loadAll() {
  s.loading = true;
  s.error = null;
  render();
  try {
    const [settings, models, health, system, tools, audit] = await Promise.all([
      api.get('/api/settings'),
      api.get('/api/models').catch(() => null),
      api.get('/api/health').catch(() => null),
      api.get('/api/system').catch(() => null),
      api.get('/api/tools').catch((err) => ({ __error: err.message })),
      api.get('/api/audit?limit=1').catch((err) => ({ __error: err.message })),
    ]);
    if (disposed) return;
    s.settings = settings || {};
    s.draft = clone(s.settings);
    s.dirty = false;
    s.models = asList(models, 'providers');
    s.health = health;
    s.providers = asList(health, 'providers');
    s.system = system || state.system || null;
    if (tools && tools.__error) {
      s.tools = { loading: false, error: tools.__error, items: [] };
    } else {
      s.tools = { loading: false, error: null, items: asList(tools, 'tools', 'items') };
    }
    if (audit && audit.__error) {
      s.audit = { loading: false, error: audit.__error, chain: null };
    } else {
      s.audit = { loading: false, error: null, chain: audit?.chain || null };
    }
    s.loading = false;
    render();
  } catch (err) {
    if (disposed) return;
    s.loading = false;
    s.error = err.message || String(err);
    render();
  }
}

async function loadTools() {
  s.tools.loading = true;
  s.tools.error = null;
  renderToolsCard();
  try {
    const data = await api.get('/api/tools');
    if (disposed) return;
    s.tools = { loading: false, error: null, items: asList(data, 'tools', 'items') };
    renderToolsCard();
  } catch (err) {
    if (disposed) return;
    s.tools = { loading: false, error: err.message || String(err), items: [] };
    renderToolsCard();
  }
}

/* ---------------- 渲染 ---------------- */
function render() {
  if (!rootEl) return;
  if (s.loading) {
    rootEl.innerHTML = `<div class="page"><div class="studio-loading">${ui.spinner('lg')}<span>正在加载设置与系统信息…</span></div></div>`;
    return;
  }
  if (s.error) {
    rootEl.innerHTML = `<div class="page">
      <div class="empty">
        <div class="empty-icon">${icon('alert')}</div>
        <div class="empty-title">设置加载失败</div>
        <div class="empty-desc">${escapeHtml(s.error)}</div>
        <div class="empty-actions"><button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button></div>
      </div>
    </div>`;
    rootEl.querySelector('[data-retry]')?.addEventListener('click', loadAll);
    return;
  }

  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">设置 <span class="badge neutral" id="settings-dirty-badge"></span></div>
        <div class="page-sub">路由档位、审批策略、安全开关与扩展工具。保存后立即影响后续 Agent 运行。密钥只显示脱敏结果，完整 Key 永远不回传浏览器。</div>
      </div>
      <div class="page-actions">
        <button class="btn ghost" id="settings-refresh" type="button">${icon('refresh')}刷新</button>
        <button class="btn primary" id="settings-save" type="button">${icon('check')}保存策略</button>
      </div>
    </div>

    <div class="settings-layout">
      <div style="min-width:0">
        <section class="card settings-section" id="settings-keys-card"></section>
        <section class="card settings-section" id="settings-policy-card"></section>
        <section class="card settings-section" id="settings-tools-card"></section>
      </div>
      <aside class="settings-side">
        <div class="card" id="settings-audit-card"></div>
        <div class="card" id="settings-system-card"></div>
        <div class="card" id="settings-about-card"></div>
        <div class="card" id="settings-demo-card"></div>
      </aside>
    </div>
  </div>`;

  renderKeysCard();
  renderPolicyCard();
  renderToolsCard();
  renderAuditCard();
  renderSystemCard();
  renderAboutCard();
  renderDemoCard();
  bindShell();
  updateDirty();
}

function bindShell() {
  rootEl.querySelector('#settings-refresh')?.addEventListener('click', () => {
    loadAll();
    toast('正在刷新设置', 'info', { timeout: 1200 });
  });
  rootEl.querySelector('#settings-save')?.addEventListener('click', saveSettings);
}

/* ---------------- 密钥状态 ---------------- */
function renderKeysCard() {
  const host = rootEl?.querySelector('#settings-keys-card');
  if (!host) return;
  const modelById = new Map(s.models.map((p) => [p.id, p]));
  const rows = s.providers.map((p) => {
    const model = modelById.get(p.id) || {};
    const restricted = Boolean(model.restricted || p.restricted);
    return { ...p, note: model.note || '', restricted, vendor: model.vendor || '' };
  });
  if (!rows.length) {
    // /api/health 不可用时回退到 /api/models 的脱敏信息
    s.models.forEach((p) => {
      rows.push({
        id: p.id,
        name: p.name,
        vendor: p.vendor || '',
        hasKey: p.hasKey,
        keyMasked: p.keyMasked,
        keyEnv: '',
        note: p.note || '',
        restricted: Boolean(p.restricted),
        modelCount: asList(p, 'models').length,
      });
    });
  }
  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">模型密钥状态 <span class="sub">来自 /api/health 与 /api/models · 仅脱敏展示</span></div>
      <span class="badge ${rows.some((r) => r.hasKey) ? 'ok' : 'warn'}">${rows.filter((r) => r.hasKey).length}/${rows.length} 已配置</span>
    </div>
    <div class="card-body">
      ${rows.length
        ? `<div class="table-wrap key-table" style="border:0;border-radius:0;background:transparent">
            <table class="table studio-table">
              <thead><tr><th>供应商</th><th>Key 环境变量</th><th>状态</th><th>脱敏值</th><th style="width:32%">说明</th></tr></thead>
              <tbody>${rows
                .map(
                  (p) => `<tr>
                    <td><div class="studio-cell-main"><span class="title">${escapeHtml(p.name || p.id)}</span><span class="sub">${escapeHtml(p.vendor || p.id)}</span></div></td>
                    <td><div class="key-cell"><span class="mono">${escapeHtml(p.keyEnv || '—')}</span><span class="k-env">${escapeHtml(p.id)}</span></div></td>
                    <td>${p.hasKey ? ui.badge('已配置', 'ok') : ui.badge('未配置', 'err')}${p.restricted ? ` ${ui.badge('受限', 'warn')}` : ''}</td>
                    <td>${p.hasKey ? `<span class="key-mask">${escapeHtml(p.keyMasked || '••••')}</span>` : '<span class="muted">—</span>'}</td>
                    <td style="font-size:11.5px">${escapeHtml(p.note || '')}${p.restricted ? '<br/><span class="text-amber">该分组直连网关返回 403，默认路由自动跳过；单模型测试会展示真实错误。</span>' : ''}</td>
                  </tr>`
                )
                .join('')}</tbody>
            </table>
          </div>`
        : ui.empty({ iconName: 'lock', title: '暂无供应商信息', desc: '无法从 /api/health 或 /api/models 读取模型供应商状态。' })}
      <div class="studio-notice info mt-12">
        ${icon('lock')}
        <div>修改密钥：编辑项目根目录 <code>.env</code> 中对应的 <code>*_API_KEY</code>，保存后重启 <code>node server.mjs</code>。出于安全考虑，本页不提供在线填写 Key 的入口，也永远不会显示完整 Key。</div>
      </div>
    </div>`;
}

/* ---------------- 策略与安全开关 ---------------- */
function switchRow(setting, title, desc, checked) {
  return `<div class="settings-switch-row">
    <div class="ss-main">
      <div class="ss-title">${escapeHtml(title)}</div>
      <div class="ss-desc">${escapeHtml(desc)}</div>
    </div>
    <div class="ss-ctl">
      <label class="switch"><input type="checkbox" data-setting="${escapeHtml(setting)}" ${checked ? 'checked' : ''} /><span class="track"></span></label>
    </div>
  </div>`;
}

function renderPolicyCard() {
  const host = rootEl?.querySelector('#settings-policy-card');
  if (!host) return;
  const d = s.draft || {};
  const guardrails = asObj(d.guardrails);
  const profiles = asList(s.system, 'profiles');
  const profileList = profiles.length
    ? profiles
    : [
        { id: 'quality', label: '质量优先' },
        { id: 'balanced', label: '均衡' },
        { id: 'speed', label: '速度优先' },
        { id: 'cost', label: '成本优先' },
      ];
  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">路由与审批策略</div>
      ${d.updatedAt ? `<span class="studio-xs muted">上次更新 ${escapeHtml(fmtDate(d.updatedAt))}</span>` : ''}
    </div>
    <div class="card-body">
      <div class="form-grid">
        <div class="field">
          <label class="label">默认路由档位</label>
          <select class="select" data-setting="routingProfile">
            ${profileList.map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === d.routingProfile ? 'selected' : ''}>${escapeHtml(p.label || p.id)}</option>`).join('')}
          </select>
          <span class="hint">规划/执行/审查/撰写各角色按档位选择不同模型，失败自动降级。</span>
        </div>
        <div class="field">
          <label class="label">默认任务模式</label>
          <select class="select" data-setting="defaultMode">
            <option value="single" ${d.defaultMode === 'single' ? 'selected' : ''}>单 Agent（更快更省）</option>
            <option value="team" ${d.defaultMode === 'team' ? 'selected' : ''}>AI 团队（多代理分工，AI 控制 AI）</option>
          </select>
          <span class="hint">工作台新建任务时的默认模式。</span>
        </div>
        <div class="field">
          <label class="label">工具超时（毫秒）</label>
          <input class="input" type="number" min="5000" max="300000" step="1000" data-setting="toolTimeoutMs" value="${escapeHtml(String(d.toolTimeoutMs ?? 45000))}" />
          <span class="hint">5000 ~ 300000 ms，逐工具调用超时上限。</span>
        </div>
        <div class="field">
          <label class="label">数据保留（天）</label>
          <input class="input" type="number" min="1" max="3650" step="1" data-setting="retentionDays" value="${escapeHtml(String(d.retentionDays ?? 30))}" />
          <span class="hint">1 ~ 3650 天，用于运行/审计数据的保留策略。</span>
        </div>
      </div>
      <div class="divider"></div>
      <div class="label mb-8">审批模式</div>
      <div class="tabs mb-8" id="settings-approval-tabs">
        ${APPROVAL_MODES.map(
          (m) => `<button class="tab ${d.approvalMode === m.id ? 'active' : ''}" type="button" data-approval="${m.id}" title="${escapeHtml(m.desc)}">${escapeHtml(m.label)}</button>`
        ).join('')}
      </div>
      <div class="hint mb-12" id="settings-approval-hint">${escapeHtml(APPROVAL_MODES.find((m) => m.id === d.approvalMode)?.desc || '')}</div>
      <div class="policy-grid">
        ${switchRow('allowShell', '允许执行本机命令', '关闭后 Agent 的 run_command 工具不可用（审批策略之外的第二道闸）。', d.allowShell !== false)}
        ${switchRow('allowFileWrite', '允许写入文件', '关闭后 write_file 等写操作不可用；读取类工具不受影响。', d.allowFileWrite !== false)}
        ${switchRow('autoMemory', '自动记忆', '每轮任务结束后自动抽取 ≤3 条记忆入库，并在新任务开始时召回。', d.autoMemory !== false)}
        ${switchRow('showReasoning', '展示思考过程', '在界面展示模型的 reasoning 内容（若模型支持）。', d.showReasoning !== false)}
      </div>
      <div class="divider"></div>
      <div class="label mb-8">安全护栏</div>
      <div class="policy-grid">
        ${switchRow('guardrails.injectionScan', '提示注入扫描', '扫描用户输入与检索内容中的"忽略指令/角色覆盖/索要密钥"等特征。', guardrails.injectionScan !== false)}
        ${switchRow('guardrails.redaction', '敏感信息脱敏', '对输出中的疑似密钥/令牌做脱敏处理。', guardrails.redaction !== false)}
        ${switchRow('guardrails.piiMask', 'PII 掩码', '对手机号、身份证号等个人信息做掩码（默认关闭）。', guardrails.piiMask === true)}
        ${switchRow('guardrails.citationRequired', '强制引用', '要求回答关键结论必须带知识库/工具来源引用。', guardrails.citationRequired !== false)}
      </div>
    </div>`;

  host.querySelectorAll('[data-setting]').forEach((input) => {
    input.addEventListener('change', () => onSettingChange(input));
    input.addEventListener('input', () => onSettingChange(input));
  });
  host.querySelectorAll('[data-approval]').forEach((btn) => {
    btn.addEventListener('click', () => {
      s.draft.approvalMode = btn.getAttribute('data-approval');
      host.querySelectorAll('[data-approval]').forEach((b) => b.classList.toggle('active', b === btn));
      const hint = host.querySelector('#settings-approval-hint');
      if (hint) hint.textContent = APPROVAL_MODES.find((m) => m.id === s.draft.approvalMode)?.desc || '';
      markDirty();
    });
  });
}

function onSettingChange(input) {
  const path = input.getAttribute('data-setting');
  if (!path || !s.draft) return;
  let value;
  if (input.type === 'checkbox') value = input.checked;
  else if (input.type === 'number') value = input.value === '' ? undefined : Number(input.value);
  else value = input.value;
  if (value === undefined) return;
  if (path.includes('.')) {
    const [root, key] = path.split('.');
    s.draft[root] = { ...asObj(s.draft[root]), [key]: value };
  } else {
    s.draft[path] = value;
  }
  markDirty();
}

function markDirty() {
  s.dirty = true;
  updateDirty();
}

function updateDirty() {
  const badge = rootEl?.querySelector('#settings-dirty-badge');
  const saveBtn = rootEl?.querySelector('#settings-save');
  if (badge) badge.textContent = s.dirty ? '有未保存修改' : '已保存';
  if (badge) badge.className = `badge ${s.dirty ? 'warn' : 'neutral'}`;
  if (saveBtn) {
    saveBtn.disabled = !s.dirty || s.saving;
    saveBtn.innerHTML = s.saving ? `${ui.spinner()}保存中…` : `${icon('check')}保存策略`;
  }
}

async function saveSettings() {
  if (!s.draft || s.saving) return;
  s.saving = true;
  updateDirty();
  const payload = {
    routingProfile: s.draft.routingProfile,
    approvalMode: s.draft.approvalMode,
    defaultMode: s.draft.defaultMode,
    allowShell: Boolean(s.draft.allowShell),
    allowFileWrite: Boolean(s.draft.allowFileWrite),
    autoMemory: Boolean(s.draft.autoMemory),
    showReasoning: Boolean(s.draft.showReasoning),
    toolTimeoutMs: Number(s.draft.toolTimeoutMs),
    retentionDays: Number(s.draft.retentionDays),
    guardrails: {
      injectionScan: Boolean(asObj(s.draft.guardrails).injectionScan),
      redaction: Boolean(asObj(s.draft.guardrails).redaction),
      piiMask: Boolean(asObj(s.draft.guardrails).piiMask),
      citationRequired: Boolean(asObj(s.draft.guardrails).citationRequired),
    },
  };
  try {
    const next = await api.patch('/api/settings', payload);
    if (disposed) return;
    s.settings = next || payload;
    s.draft = clone(s.settings);
    s.dirty = false;
    toast('设置已保存并生效', 'ok');
    ctxRef?.refreshShell?.();
  } catch (err) {
    toast(`保存失败：${err.message}`, 'err');
  } finally {
    if (!disposed) {
      s.saving = false;
      updateDirty();
      renderPolicyCard();
    }
  }
}

/* ---------------- 自定义工具 ---------------- */
function toolCardHtml(tool) {
  const params = asList(tool, 'params');
  const typeLabel = tool.type === 'command' ? '命令' : 'HTTP';
  const typeTone = tool.type === 'command' ? 'err' : 'info';
  return `<div class="tool-card" data-tool-id="${escapeHtml(tool.id)}">
    <div class="t-head">
      <span class="t-name">${escapeHtml(tool.name || '')}</span>
      ${ui.badge(typeLabel, typeTone)}
      ${ui.badge(RISK_LABELS[tool.risk] || tool.risk || '低风险', RISK_TONE[tool.risk] || 'neutral')}
      ${tool.enabled === false ? ui.badge('已停用', 'neutral') : ui.badge('已启用', 'ok')}
      <div class="t-actions">
        <label class="switch" title="启用/停用该工具"><input type="checkbox" data-tool-toggle="${escapeHtml(tool.id)}" ${tool.enabled !== false ? 'checked' : ''} /><span class="track"></span></label>
        <button class="btn ghost sm" type="button" data-tool-test="${escapeHtml(tool.id)}">测试</button>
        <button class="icon-btn" type="button" title="编辑" data-tool-edit="${escapeHtml(tool.id)}">${icon('edit')}</button>
        <button class="icon-btn danger" type="button" title="删除" data-tool-del="${escapeHtml(tool.id)}">${icon('trash')}</button>
      </div>
    </div>
    <div class="t-desc">${escapeHtml(tool.description || '')}</div>
    <div class="t-meta">
      <span class="mono">${
        tool.type === 'command'
          ? escapeHtml(String(tool.config?.command || '').slice(0, 80))
          : `${escapeHtml(String(tool.config?.method || 'GET'))} ${escapeHtml(String(tool.config?.url || '').slice(0, 80))}`
      }</span>
      ${tool.updatedAt ? `<span>更新于 ${escapeHtml(fmtDate(tool.updatedAt))}</span>` : ''}
    </div>
    ${params.length
      ? `<div class="t-params">${params
          .map((p) => `<span class="tag" title="${escapeHtml(p.description || '')}">${escapeHtml(p.name)}${p.required ? '*' : ''}: ${escapeHtml(p.type || 'string')}</span>`)
          .join('')}</div>`
      : ''}
  </div>`;
}

function renderToolsCard() {
  const host = rootEl?.querySelector('#settings-tools-card');
  if (!host) return;
  let body = '';
  if (s.tools.loading) {
    body = `<div class="studio-loading" style="padding:28px">${ui.spinner()}<span>加载自定义工具…</span></div>`;
  } else if (s.tools.error) {
    body = `<div class="empty" style="padding:26px 16px">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">自定义工具加载失败</div>
      <div class="empty-desc">${escapeHtml(s.tools.error)}</div>
      <div class="empty-actions"><button class="btn soft sm" type="button" data-retry-tools="1">重试</button></div>
    </div>`;
  } else if (!s.tools.items.length) {
    body = ui.empty({
      iconName: 'wrench',
      title: '还没有自定义工具',
      desc: '注册 HTTP 或命令类工具后，会动态合并进 Agent 工具表；参数 schema 会在调用前校验，命令类工具测试后会写入高风险审计。',
      actionsHtml: `<button class="btn primary" type="button" id="settings-tool-empty-new">${icon('plus')}新建工具</button>`,
    });
  } else {
    body = s.tools.items.map(toolCardHtml).join('');
  }

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">工具权限与自定义工具 <span class="sub">${s.tools.items.length} 个</span></div>
      <div class="row gap-sm">
        <button class="btn ghost sm" type="button" id="settings-tools-refresh">${icon('refresh')}刷新</button>
        <button class="btn soft sm" type="button" id="settings-tool-new">${icon('plus')}新建工具</button>
      </div>
    </div>
    <div class="card-body">
      <div class="studio-notice info mb-12">
        ${icon('shield')}
        <div>内置工具风险分级：读取类（knowledge_search/read_file/list_dir）自动执行；写入/低风险（write_file/memory_save/generate_image）按审批模式；中风险（http_fetch/spawn_agent）与高风险（run_command/手机操作）默认需人工确认。自定义工具按创建时指定的风险等级参与同一套审批策略。</div>
      </div>
      ${body}
    </div>`;

  host.querySelector('#settings-tools-refresh')?.addEventListener('click', loadTools);
  host.querySelector('[data-retry-tools]')?.addEventListener('click', loadTools);
  host.querySelector('#settings-tool-new')?.addEventListener('click', () => openToolModal());
  host.querySelector('#settings-tool-empty-new')?.addEventListener('click', () => openToolModal());
  host.querySelectorAll('[data-tool-toggle]').forEach((input) => {
    input.addEventListener('change', async () => {
      const id = input.getAttribute('data-tool-toggle');
      try {
        await api.patch(`/api/tools/${encodeURIComponent(id)}`, { enabled: input.checked });
        toast(input.checked ? '工具已启用' : '工具已停用', 'ok');
        await loadTools();
      } catch (err) {
        toast(`更新失败：${err.message}`, 'err');
        await loadTools();
      }
    });
  });
  host.querySelectorAll('[data-tool-test]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = s.tools.items.find((t) => t.id === btn.getAttribute('data-tool-test'));
      if (tool) openToolTestModal(tool);
    });
  });
  host.querySelectorAll('[data-tool-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = s.tools.items.find((t) => t.id === btn.getAttribute('data-tool-edit'));
      if (tool) openToolModal(tool);
    });
  });
  host.querySelectorAll('[data-tool-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-tool-del');
      const tool = s.tools.items.find((t) => t.id === id);
      const ok = await confirmDialog({
        title: '删除自定义工具',
        message: `确定删除工具「${tool?.name || id}」吗？删除后 Agent 将无法再调用它。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/tools/${encodeURIComponent(id)}`);
        toast('工具已删除', 'ok');
        await loadTools();
      } catch (err) {
        toast(`删除失败：${err.message}`, 'err');
      }
    });
  });
}

function paramRowHtml(param = {}) {
  return `<div class="param-row">
    <input class="input" data-p-name placeholder="参数名" value="${escapeHtml(param.name || '')}" />
    <select class="select" data-p-type>
      ${['string', 'number', 'integer', 'boolean', 'object', 'array']
        .map((t) => `<option value="${t}" ${(param.type || 'string') === t ? 'selected' : ''}>${t}</option>`)
        .join('')}
    </select>
    <label class="checkbox" title="必填"><input type="checkbox" data-p-required ${param.required ? 'checked' : ''} />必填</label>
    <input class="input p-desc" data-p-desc placeholder="参数说明" value="${escapeHtml(param.description || '')}" />
    <button class="icon-btn danger p-del" type="button" title="删除参数">${icon('x')}</button>
  </div>`;
}

function openToolModal(existing = null) {
  const isEdit = Boolean(existing);
  const tool = existing || {};
  const config = asObj(tool.config);
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field">
        <label class="label">工具名<span class="req">*</span></label>
        <input class="input" name="name" placeholder="例如：weather_query" value="${escapeHtml(tool.name || '')}" />
        <span class="hint">字母开头，2~41 位，仅字母/数字/下划线/短横线（供模型 function call）。</span>
      </div>
      <div class="field">
        <label class="label">类型</label>
        <select class="select" name="type">
          <option value="http" ${tool.type !== 'command' ? 'selected' : ''}>HTTP 请求</option>
          <option value="command" ${tool.type === 'command' ? 'selected' : ''}>命令（PowerShell，高风险）</option>
        </select>
      </div>
      <div class="field span-2">
        <label class="label">工具描述<span class="req">*</span></label>
        <input class="input" name="description" placeholder="告诉模型这个工具做什么、什么时候用" value="${escapeHtml(tool.description || '')}" />
      </div>
      <div class="field">
        <label class="label">风险等级</label>
        <select class="select" name="risk">
          ${['low', 'medium', 'high'].map((r) => `<option value="${r}" ${(tool.risk || (tool.type === 'command' ? 'high' : 'medium')) === r ? 'selected' : ''}>${RISK_LABELS[r]}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="label">&nbsp;</label>
        <label class="checkbox"><input type="checkbox" name="enabled" ${tool.enabled !== false ? 'checked' : ''} />创建后立即启用（Agent 可调用）</label>
      </div>
    </div>
    <div class="divider"></div>
    <div class="row between mb-8">
      <span class="label">参数 schema</span>
      <button class="btn ghost sm" type="button" id="tool-add-param">${icon('plus')}添加参数</button>
    </div>
    <div class="param-editor" id="tool-params">
      ${asList(tool, 'params').map(paramRowHtml).join('')}
    </div>
    <div class="hint" style="margin-top:6px">模板中可用 <code>{{参数名}}</code> 引用参数；HTTP 的 url/bodyTemplate 与命令模板都会做变量替换。</div>
    <div class="divider"></div>
    <div data-type-section="http" class="${tool.type === 'command' ? 'studio-hidden' : ''}">
      <div class="form-grid">
        <div class="field span-2">
          <label class="label">请求 URL<span class="req">*</span></label>
          <input class="input" name="url" placeholder="https://api.example.com/search?q={{query}}" value="${escapeHtml(config.url || '')}" />
        </div>
        <div class="field">
          <label class="label">方法</label>
          <select class="select" name="method">
            ${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => `<option value="${m}" ${String(config.method || 'GET').toUpperCase() === m ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="label">请求头（JSON 对象）</label>
          <input class="input" name="headers" placeholder='{"Authorization":"Bearer ..."}' value="${escapeHtml(config.headers && Object.keys(config.headers).length ? JSON.stringify(config.headers) : '')}" />
        </div>
        <div class="field span-2">
          <label class="label">请求体模板（POST/PUT/PATCH）</label>
          <textarea class="textarea" name="bodyTemplate" rows="3" placeholder='{"query":"{{query}}"}'>${escapeHtml(config.bodyTemplate || '')}</textarea>
        </div>
      </div>
    </div>
    <div data-type-section="command" class="${tool.type === 'command' ? '' : 'studio-hidden'}">
      <div class="field">
        <label class="label">PowerShell 命令模板<span class="req">*</span></label>
        <textarea class="textarea" name="command" rows="3" placeholder="Get-ChildItem {{path}}">${escapeHtml(config.command || '')}</textarea>
        <span class="hint">命令会在本机以 PowerShell 执行（超时 30s、输出截断 20KB）；仅由显式测试按钮或经审批的 Agent 调用触发。</span>
      </div>
    </div>`;

  const paramsHost = body.querySelector('#tool-params');
  const addParamBtn = body.querySelector('#tool-add-param');
  const bindParamRow = (row) => {
    row.querySelector('.p-del')?.addEventListener('click', () => row.remove());
  };
  paramsHost.querySelectorAll('.param-row').forEach(bindParamRow);
  addParamBtn.addEventListener('click', () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = paramRowHtml();
    const row = wrapper.firstElementChild;
    bindParamRow(row);
    paramsHost.appendChild(row);
    row.querySelector('[data-p-name]')?.focus();
  });

  const typeSelect = body.querySelector('[name="type"]');
  const syncType = () => {
    const isCommand = typeSelect.value === 'command';
    body.querySelectorAll('[data-type-section]').forEach((section) => {
      const match = section.getAttribute('data-type-section') === (isCommand ? 'command' : 'http');
      section.classList.toggle('studio-hidden', !match);
    });
    const riskSelect = body.querySelector('[name="risk"]');
    if (!isEdit) riskSelect.value = isCommand ? 'high' : 'medium';
  };
  typeSelect.addEventListener('change', syncType);
  syncType();

  modal({
    title: isEdit ? '编辑自定义工具' : '新建自定义工具',
    body,
    width: 760,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: isEdit ? '保存修改' : '创建工具',
        cls: 'primary',
        onClick: async () => {
          const type = typeSelect.value;
          const params = [...paramsHost.querySelectorAll('.param-row')]
            .map((row) => ({
              name: row.querySelector('[data-p-name]').value.trim(),
              type: row.querySelector('[data-p-type]').value,
              required: row.querySelector('[data-p-required]').checked,
              description: row.querySelector('[data-p-desc]').value.trim(),
            }))
            .filter((p) => p.name);
          const payload = {
            name: body.querySelector('[name="name"]').value.trim(),
            description: body.querySelector('[name="description"]').value.trim(),
            type,
            risk: body.querySelector('[name="risk"]').value,
            enabled: body.querySelector('[name="enabled"]').checked,
            params,
            config:
              type === 'http'
                ? {
                    url: body.querySelector('[name="url"]').value.trim(),
                    method: body.querySelector('[name="method"]').value,
                    headers: parseHeaders(body.querySelector('[name="headers"]').value),
                    bodyTemplate: body.querySelector('[name="bodyTemplate"]').value,
                  }
                : { command: body.querySelector('[name="command"]').value.trim() },
          };
          if (!payload.name) {
            toast('请填写工具名', 'warn');
            return false;
          }
          if (!payload.description) {
            toast('请填写工具描述', 'warn');
            return false;
          }
          if (type === 'http' && !payload.config.url) {
            toast('请填写请求 URL', 'warn');
            return false;
          }
          if (type === 'command' && !payload.config.command) {
            toast('请填写命令模板', 'warn');
            return false;
          }
          try {
            if (isEdit) {
              await api.patch(`/api/tools/${encodeURIComponent(existing.id)}`, payload);
              toast('工具已更新', 'ok');
            } else {
              await api.post('/api/tools', payload);
              toast('工具已创建', 'ok');
            }
            await loadTools();
            return true;
          } catch (err) {
            toast(`${isEdit ? '保存' : '创建'}失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
  setTimeout(() => body.querySelector('[name="name"]')?.focus(), 30);
}

function parseHeaders(text) {
  const raw = String(text || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
    return parsed;
  } catch (err) {
    throw new Error(`请求头不是合法 JSON 对象：${err.message}`);
  }
}

function openToolTestModal(tool) {
  const params = asList(tool, 'params');
  const example = {};
  for (const p of params) {
    example[p.name] =
      p.type === 'number' || p.type === 'integer' ? 1 : p.type === 'boolean' ? true : p.type === 'array' ? [] : p.type === 'object' ? {} : '';
  }
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="row gap-sm wrap mb-12">
      <span class="mono">${escapeHtml(tool.name)}</span>
      ${ui.badge(tool.type === 'command' ? '命令' : 'HTTP', tool.type === 'command' ? 'err' : 'info')}
      ${ui.badge(RISK_LABELS[tool.risk] || tool.risk || '', RISK_TONE[tool.risk] || 'neutral')}
      ${tool.enabled === false ? ui.badge('已停用（测试仍可执行）', 'warn') : ''}
    </div>
    <div class="studio-notice ${tool.type === 'command' ? 'danger' : 'info'}">
      ${icon(tool.type === 'command' ? 'alert' : 'info')}
      <div>${tool.type === 'command' ? '该工具会在本机真实执行 PowerShell 命令，仅当你确认参数安全时再点击下方按钮。' : '该测试会发起真实 HTTP 请求（超时 20s），返回内容截断 20KB。'}</div>
    </div>
    <div class="field mt-12">
      <label class="label">调用参数（JSON 对象）</label>
      <textarea class="textarea" name="args" rows="5" style="font-family:var(--font-mono);font-size:12px">${escapeHtml(JSON.stringify(example, null, 2))}</textarea>
      <span class="hint">${params.length ? `需要参数：${params.map((p) => `${p.name}(${p.type}${p.required ? '，必填' : ''})`).join('、')}` : '该工具没有声明参数。'}</span>
    </div>
    <div class="divider"></div>
    <div id="tool-test-output"><div class="hint">尚未执行。</div></div>`;

  const output = body.querySelector('#tool-test-output');
  modal({
    title: '测试自定义工具',
    body,
    width: 680,
    actions: [
      { label: '关闭', cls: 'ghost' },
      {
        label: tool.type === 'command' ? '执行命令测试' : '发起测试请求',
        cls: tool.type === 'command' ? 'danger' : 'primary',
        onClick: async () => {
          let args;
          try {
            const text = body.querySelector('[name="args"]').value.trim();
            args = text ? JSON.parse(text) : {};
            if (typeof args !== 'object' || Array.isArray(args)) throw new Error('args 必须是 JSON 对象');
          } catch (err) {
            toast(`参数不是合法 JSON：${err.message}`, 'warn');
            return false;
          }
          output.innerHTML = `<div class="studio-loading" style="padding:18px">${ui.spinner()}<span>执行中…</span></div>`;
          try {
            const result = await api.post(`/api/tools/${encodeURIComponent(tool.id)}/test`, { args });
            if (disposed) return false;
            output.innerHTML = toolTestResultHtml(result);
            toast(result?.ok ? '测试成功' : '测试完成（返回失败）', result?.ok ? 'ok' : 'warn');
          } catch (err) {
            output.innerHTML = `<div class="studio-notice danger">${icon('alert')}<div>测试失败：${escapeHtml(err.message)}</div></div>`;
            toast('测试失败', 'err');
          }
          return false;
        },
      },
    ],
  });
}

function toolTestResultHtml(result) {
  const ok = Boolean(result?.ok);
  const latency = Number(result?.latencyMs);
  return `
    <div class="row gap-sm wrap mb-8">
      ${ok ? ui.badge('执行成功', 'ok') : ui.badge('执行失败', 'err')}
      <span class="badge neutral">耗时 ${escapeHtml(Number.isFinite(latency) ? `${Math.round(latency)}ms` : '—')}</span>
    </div>
    ${result?.error ? `<div class="studio-notice danger mb-8">${icon('alert')}<div>${escapeHtml(result.error)}</div></div>` : ''}
    <pre class="studio-json">${escapeHtml(JSON.stringify(result?.result ?? null, null, 2))}</pre>`;
}

/* ---------------- 侧栏：审计 / 系统 / 关于 / 演示数据 ---------------- */
function renderAuditCard() {
  const host = rootEl?.querySelector('#settings-audit-card');
  if (!host) return;
  const chain = s.audit.chain;
  const ok = chain?.ok !== false;
  host.innerHTML = `
    <div class="card-head"><div class="card-title">审计与数据</div></div>
    <div class="card-body">
      <div class="audit-chain ${s.audit.error ? 'err' : ok ? 'ok' : 'err'}" style="padding:11px 12px">
        <div class="ac-icon">${icon(s.audit.error ? 'alert' : ok ? 'shield' : 'alert')}</div>
        <div class="ac-main">
          <div class="ac-title">${s.audit.error ? '审计状态读取失败' : ok ? '审计链完整' : '审计链异常'}</div>
          <div class="ac-sub">${s.audit.error ? escapeHtml(s.audit.error) : `${Number(chain?.count) || 0} 条记录 · 链头 ${escapeHtml(String(chain?.headHash || 'GENESIS').slice(0, 18))}…`}</div>
        </div>
      </div>
      <div class="col gap-sm mt-12">
        <button class="btn soft block" type="button" id="settings-audit-export">${icon('download')}导出审计日志（JSONL）</button>
        <button class="btn ghost block" type="button" id="settings-goto-obs">${icon('activity')}打开可观测性详情</button>
      </div>
      <div class="hint mt-8">审计导出会额外写入一条 export 审计记录；导出按时间正序，便于外部工具重算哈希链。</div>
    </div>`;
  host.querySelector('#settings-audit-export')?.addEventListener('click', exportAudit);
  host.querySelector('#settings-goto-obs')?.addEventListener('click', () => ctxRef?.navigate?.('observability'));
}

async function exportAudit() {
  try {
    const res = await fetch('/api/audit/export');
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        message = data?.error || message;
      } catch {
        /* ignore */
      }
      throw new Error(message);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `ai-native-studio-audit-${new Date().toISOString().slice(0, 10)}.jsonl`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('审计日志已导出（JSONL）', 'ok');
  } catch (err) {
    toast(`导出失败：${err.message}`, 'err');
  }
}

function renderSystemCard() {
  const host = rootEl?.querySelector('#settings-system-card');
  if (!host) return;
  const sys = s.system || {};
  const row = (k, v, mono = false) =>
    `<div class="studio-kv-row"><span class="k">${escapeHtml(k)}</span><span class="v ${mono ? 'mono' : ''}">${escapeHtml(v == null || v === '' ? '—' : String(v))}</span></div>`;
  const lanUrls = asList(sys, 'lanUrls');
  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">系统信息 <span class="sub">/api/system</span></div>
      <button class="icon-btn" type="button" id="settings-sys-refresh" title="刷新系统信息">${icon('refresh')}</button>
    </div>
    <div class="card-body">
      ${sys.app
        ? `<div class="studio-kv">
            ${row('应用 / 版本', `${sys.app} v${sys.version || ''}`)}
            ${row('Node', sys.node, true)}
            ${row('平台', sys.platform)}
            ${row('监听地址', `${sys.host || '—'}:${sys.port ?? '—'}`, true)}
            ${row('本机访问', sys.localUrl, true)}
            ${lanUrls.length ? row('局域网访问', lanUrls.join('  '), true) : row('局域网访问', '未检测到可用网卡')}
            ${row('模型网关', sys.relayBaseURL, true)}
            ${row('数据目录', sys.dataDir, true)}
            ${row('工作目录', sys.workspaceDir, true)}
            ${row('运行时长', fmtUptime(sys.uptimeSec))}
            ${row('启动时间', fmtDate(sys.startedAt))}
            ${row('单次运行上限', `${Math.round((Number(sys.maxRunMs) || 0) / 1000)} 秒`)}
          </div>`
        : `<div class="hint">系统信息暂不可用（/api/system 请求失败）。</div>`}
    </div>`;
  host.querySelector('#settings-sys-refresh')?.addEventListener('click', loadAll);
}

function renderAboutCard() {
  const host = rootEl?.querySelector('#settings-about-card');
  if (!host) return;
  const sys = s.system || {};
  host.innerHTML = `
    <div class="card-head"><div class="card-title">关于</div></div>
    <div class="card-body">
      <div class="settings-about">
        <div class="a-logo">AN</div>
        <div>
          <div class="a-name">${escapeHtml(sys.app || 'AI Native Studio')}</div>
          <div class="a-sub">原生智能工作台 · v${escapeHtml(sys.version || '1.0.0')}</div>
        </div>
      </div>
      <div class="studio-kv mt-12">
        <div class="studio-kv-row"><span class="k">技术栈</span><span class="v">Node.js 内置模块 + 原生 ES Modules</span></div>
        <div class="studio-kv-row"><span class="k">依赖</span><span class="v">零 npm 依赖 · 零构建</span></div>
        <div class="studio-kv-row"><span class="k">模型供应商</span><span class="v">${s.providers.length || s.models.length} 家（OpenAI 兼容网关）</span></div>
        <div class="studio-kv-row"><span class="k">运行模式</span><span class="v">本地优先 · 手机局域网访问</span></div>
      </div>
      <div class="hint mt-8">产品定位：以模型为核心逻辑单元、可自主规划执行、可被审计的 AI Native 工作台原型。</div>
    </div>`;
}

function renderDemoCard() {
  const host = rootEl?.querySelector('#settings-demo-card');
  if (!host) return;
  const sys = s.system || {};
  host.innerHTML = `
    <div class="card-head"><div class="card-title">演示数据</div></div>
    <div class="card-body">
      <div class="studio-notice warn">
        ${icon('info')}
        <div>本产品的种子/演示数据只允许由 seed 脚本生成，管理端不会写入任何假数据。</div>
      </div>
      <div class="field mt-12">
        <label class="label">生成演示数据</label>
        <div class="row gap-sm">
          <input class="input mono" id="settings-seed-cmd" readonly value="node scripts/seed.mjs" style="font-size:12px" />
          <button class="btn ghost sm" type="button" id="settings-seed-copy">${icon('copy')}复制</button>
        </div>
        <span class="hint">在项目根目录执行（先停止服务或另开终端），会写入示例知识库/记忆/评测用例等；可重复执行前请备份 <code>${escapeHtml(String(sys.dataDir || 'data'))}</code>。</span>
      </div>
      <div class="hint">当前数据目录：<span class="mono">${escapeHtml(String(sys.dataDir || 'data'))}</span>。删除该目录下的 collections 数据并重启服务可得到干净环境（谨慎操作）。</div>
    </div>`;
  host.querySelector('#settings-seed-copy')?.addEventListener('click', () => {
    ui.copy('node scripts/seed.mjs');
  });
}

export async function mount(root, ctx) {
  rootEl = root;
  ctxRef = ctx || null;
  disposed = false;
  ensureCss(CSS);
  s.loading = true;
  s.error = null;
  s.settings = null;
  s.draft = null;
  s.dirty = false;
  s.saving = false;
  s.tools = { loading: true, error: null, items: [] };
  s.audit = { loading: true, error: null, chain: null };
  render();
  await loadAll();
  return () => {
    disposed = true;
    rootEl = null;
    ctxRef = null;
  };
}
