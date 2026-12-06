/**
 * models.js — 模型与路由页（T4 / studio-ui）
 *
 * 功能：供应商卡（健康状态/延迟/Key 脱敏/受限标记/模型列表含上下文、能力、估算价格）、
 *      刷新健康、路由档位切换、角色链路可视化、单模型真实测试。
 * 接口：GET /api/models、POST /api/models/refresh、POST /api/models/test、PATCH /api/settings
 */
import {
  api,
  ensureCss,
  escapeHtml,
  icon,
  modal,
  toast,
  ui,
  state,
  setState,
} from './core.js';

const CSS = '/css/studio.css';

const ROLE_LABELS = {
  planner: { label: '任务规划', desc: '把目标拆成可执行步骤' },
  executor: { label: '步骤执行', desc: '调用工具执行具体步骤' },
  critic: { label: '答案审查', desc: '检查幻觉与完整性' },
  composer: { label: '答案撰写', desc: '合成最终回答（流式）' },
  subagent: { label: '子代理', desc: 'AI 团队中的成员模型' },
  memory: { label: '记忆抽取', desc: '从对话中提取长期记忆' },
  evalJudge: { label: '评测评审', desc: '给评测结果打分' },
  reranker: { label: '检索重排', desc: '对检索片段重新排序' },
  image: { label: '图像生成', desc: '文本生成图像' },
};
const CAP_LABELS = {
  chat: '对话',
  stream: '流式',
  tools: '工具',
  vision: '视觉',
  json: 'JSON',
  'image-gen': '图像',
};
const SPEED_LABELS = { fast: '快', medium: '中', slow: '慢' };

const s = {
  loading: true,
  error: null,
  data: null,
  providers: [],
  roles: null,
  profiles: [],
  profile: 'balanced',
  defaultProfile: 'balanced',
  refreshingAll: false,
  refreshingProvider: null,
};

let rootEl = null;
let ctxRef = null;
let disposed = false;

/* ---------------- 数据 ---------------- */
function asList(value, ...keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function applyData(data) {
  s.data = data || {};
  s.providers = asList(data, 'providers', 'items').map((p) => ({ ...p, models: asList(p, 'models') }));
  s.roles = asObject(data?.roles);
  const profiles = asList(data, 'profiles');
  s.profiles = profiles.length
    ? profiles
    : [
        { id: 'quality', label: '质量优先', description: '规划与审查用最强模型，成本最高' },
        { id: 'balanced', label: '均衡', description: '规划用强模型、执行用快模型（推荐）' },
        { id: 'speed', label: '速度优先', description: '低延迟链路，适合轻量任务' },
        { id: 'cost', label: '成本优先', description: '经济模型 + 激进降级' },
      ];
  s.defaultProfile = data?.defaultProfile || state.profile || 'balanced';
  s.profile = state.profile || s.defaultProfile;
}

async function loadModels() {
  s.loading = true;
  s.error = null;
  render();
  try {
    const data = await api.get('/api/models');
    if (disposed) return;
    applyData(data);
    s.loading = false;
    render();
  } catch (err) {
    if (disposed) return;
    // 平台层未就绪时，尝试使用外壳已缓存的模型目录
    if (state.models?.providers?.length) {
      applyData(state.models);
      s.loading = false;
      s.error = `实时刷新失败：${err.message}`;
      render();
      return;
    }
    s.loading = false;
    s.error = err.message || String(err);
    s.providers = [];
    render();
  }
}

async function refreshHealth(providerId = null) {
  if (s.refreshingAll || s.refreshingProvider) return;
  if (providerId) s.refreshingProvider = providerId;
  else s.refreshingAll = true;
  render();
  try {
    const body = providerId ? { providerId } : {};
    const result = await api.post('/api/models/refresh', body);
    if (disposed) return;
    const updated = asList(result, 'providers', 'items');
    if (updated.length) {
      s.providers = updated.map((p) => ({ ...p, models: asList(p, 'models') }));
    } else {
      const data = await api.get('/api/models');
      if (disposed) return;
      applyData(data);
    }
    s.error = null;
    toast(providerId ? '该供应商健康状态已刷新' : '全部供应商健康状态已刷新', 'ok');
    ctxRef?.refreshShell?.();
  } catch (err) {
    toast(`刷新健康失败：${err.message}`, 'err');
  } finally {
    if (!disposed) {
      s.refreshingAll = false;
      s.refreshingProvider = null;
      render();
    }
  }
}

async function switchProfile(profileId) {
  if (profileId === s.profile) return;
  const previous = s.profile;
  s.profile = profileId;
  render();
  try {
    await api.patch('/api/settings', { routingProfile: profileId });
    setState({ profile: profileId });
    if (state.settings) state.settings.routingProfile = profileId;
    toast(`路由档位已切换为「${profileLabel(profileId)}」`, 'ok');
    ctxRef?.refreshShell?.();
  } catch (err) {
    s.profile = previous;
    render();
    toast(`切换失败：${err.message}`, 'err');
  }
}

function providerSummaryText() {
  const total = s.providers.length;
  const restricted = s.providers.filter((p) => p.restricted).length;
  const healthy = s.providers.filter((p) => !p.restricted && p.health?.status === 'ok').length;
  const noKey = s.providers.filter((p) => !p.restricted && p.hasKey === false).length;
  const parts = [`${healthy} 家可用`, restricted ? `${restricted} 家受限` : '', noKey ? `${noKey} 家缺少 Key` : ''];
  return `${total} 家供应商 · ${parts.filter(Boolean).join(' · ')}（受限供应商不计入可用统计）`;
}

/* ---------------- 渲染 ---------------- */
function render() {
  if (!rootEl) return;
  if (s.loading) {
    rootEl.innerHTML = `<div class="page"><div class="studio-loading">${ui.spinner('lg')}<span>正在加载模型目录与健康状态…</span></div></div>`;
    return;
  }
  if (s.error && !s.providers.length) {
    rootEl.innerHTML = `<div class="page">
      <div class="empty">
        <div class="empty-icon">${icon('cpu')}</div>
        <div class="empty-title">模型目录加载失败</div>
        <div class="empty-desc">${escapeHtml(s.error)}</div>
        <div class="empty-actions">
          <button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button>
          <button class="btn ghost" type="button" data-console="1">返回工作台</button>
        </div>
      </div>
    </div>`;
    rootEl.querySelector('[data-retry]')?.addEventListener('click', loadModels);
    rootEl.querySelector('[data-console]')?.addEventListener('click', () => ctxRef?.navigate?.('console'));
    return;
  }

  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">模型与路由 <span class="badge brand">多模型编排</span></div>
        <div class="page-sub">5 家供应商统一接入，按角色配置路由链；失败自动降级，调用成本实时记录。Claude 分组受限（网关直连 403），默认路由自动跳过。</div>
      </div>
      <div class="page-actions">
        <button class="btn soft" id="mdl-test" type="button">${icon('zap')}测试模型</button>
        <button class="btn primary" id="mdl-refresh" type="button" ${s.refreshingAll ? 'disabled' : ''}>
          ${s.refreshingAll ? ui.spinner() : icon('refresh')}${s.refreshingAll ? '正在探测…' : '刷新全部健康'}
        </button>
      </div>
    </div>

    ${s.error ? `<div class="studio-notice warn mb-16">${icon('alert')}<div>${escapeHtml(s.error)}（当前展示缓存目录）</div></div>` : ''}

    <section class="section">
      <div class="section-title">${icon('layers', 'sm')}路由档位 <span class="sub">影响所有角色链的模型选择，即时生效</span></div>
      <div class="grid grid-4" id="mdl-profiles">
        ${s.profiles
          .map(
            (p) => `<button class="card card-hover" type="button" data-profile="${escapeHtml(p.id)}"
              style="text-align:left;padding:13px 15px;background:${p.id === s.profile ? 'var(--accent-soft-2)' : ''};border-color:${p.id === s.profile ? 'var(--border-accent)' : 'var(--border)'};cursor:pointer;color:inherit">
              <div class="row between">
                <span style="font-size:13px;font-weight:650;color:${p.id === s.profile ? '#e4dfff' : 'var(--text)'}">${escapeHtml(p.label || p.id)}</span>
                ${p.id === s.profile ? ui.badge('当前', 'brand') : ''}
              </div>
              <div class="hint mt-4">${escapeHtml(p.description || '')}</div>
            </button>`
          )
          .join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-title">${icon('cpu', 'sm')}供应商与模型 <span class="sub">${escapeHtml(providerSummaryText())}</span></div>
      <div class="provider-grid" id="mdl-providers">${s.providers.map(providerCardHtml).join('')}</div>
    </section>

    <section class="section">
      <div class="section-title">${icon('users', 'sm')}角色路由链路 <span class="sub">当前档位「${escapeHtml(profileLabel(s.profile))}」，首选在前、失败按序降级</span></div>
      <div class="role-grid" id="mdl-roles">${roleCardsHtml()}</div>
      <div class="studio-notice info mt-12">
        ${icon('info')}
        <div>降级策略：按角色链逐个尝试候选模型；限流（429）、5xx、超时或空响应都会记录到 llm_calls 并自动切换到下一候选。受限供应商（Claude）不进入默认链路，但可在下方单独测试。</div>
      </div>
    </section>
  </div>`;

  bindPage();
}

function providerCardHtml(p) {
  const accent = p.accent || '#8b7bff';
  const health = p.health || {};
  const status = health.status || (p.hasKey === false ? 'error' : 'unknown');
  const healthTone = status === 'ok' ? 'ok' : status === 'error' ? 'err' : 'unknown';
  const healthText =
    status === 'ok'
      ? `可用${health.latencyMs ? ` · ${fmtMs(health.latencyMs)}` : ''}`
      : status === 'error'
        ? '不可用'
        : '未探测';
  const models = asList(p, 'models');
  const initial = String(p.name || p.id || '?').slice(0, 1).toUpperCase();
  return `<div class="card provider-card">
    <div class="p-accent" style="background:${escapeHtml(accent)}"></div>
    <div class="p-head">
      <div class="p-logo" style="background:${escapeHtml(accent)}">${escapeHtml(initial)}</div>
      <div class="p-title">
        <div class="p-name">
          ${escapeHtml(p.name || p.id)}
          ${p.restricted ? ui.badge('受限', 'warn') : ''}
          <span class="health-pill ${healthTone}"><span class="dot ${healthTone === 'unknown' ? 'info' : healthTone === 'ok' ? 'ok' : 'err'}"></span>${escapeHtml(healthText)}</span>
        </div>
        <div class="p-vendor">${escapeHtml(p.vendor || p.id)} · ${models.length} 个模型${health.checkedAt ? ` · 检测于 ${escapeHtml(fmtAgo(health.checkedAt))}` : ''}</div>
      </div>
      <button class="icon-btn" type="button" title="刷新该供应商健康" data-refresh="${escapeHtml(p.id)}" ${s.refreshingProvider || s.refreshingAll ? 'disabled' : ''}>
        ${s.refreshingProvider === p.id ? ui.spinner() : icon('refresh')}
      </button>
    </div>
    <div class="p-keyline">
      <span>${p.hasKey ? `<span class="dot ok"></span>` : `<span class="dot err"></span>`}</span>
      <span>Key：</span>
      ${p.hasKey ? `<span class="key-mask">${escapeHtml(p.keyMasked || '已配置（脱敏）')}</span>` : `<span class="badge err">未配置</span>`}
      ${p.keyEnv ? `<span class="mono">${escapeHtml(p.keyEnv)}</span>` : ''}
      ${p.restricted ? `<span class="mono" style="color:var(--amber)">受限分组：直连网关返回 403，默认路由跳过</span>` : ''}
    </div>
    ${p.note ? `<div class="p-note">${escapeHtml(p.note)}</div>` : ''}
    ${health.error ? `<div class="p-note" style="color:var(--red)">${icon('alert', 'sm')} ${escapeHtml(health.error)}</div>` : ''}
    <div class="p-models">
      ${models.length ? models.map((m) => modelRowHtml(p, m)).join('') : `<div class="table-empty">暂无模型元数据</div>`}
    </div>
  </div>`;
}

function modelRowHtml(provider, model) {
  const caps = asList(model, 'supports');
  const price = asObject(model.price);
  const ctxWindow = Number(model.contextWindow) || 0;
  return `<div class="model-row" style="${provider.restricted ? 'opacity:.78' : ''}">
    <div class="m-main">
      <div class="m-label">
        ${escapeHtml(model.label || model.id)}
        ${model.tier ? `<span class="tag">${escapeHtml(model.tier)}</span>` : ''}
        ${model.speed ? `<span class="tag">${escapeHtml(SPEED_LABELS[model.speed] || model.speed)}</span>` : ''}
      </div>
      <div class="m-id" title="${escapeHtml(model.id)}">${escapeHtml(model.id)}</div>
      <div class="cap-tags mt-4">${caps
        .map((c) => `<span class="cap-tag ${escapeHtml(c)}">${escapeHtml(CAP_LABELS[c] || c)}</span>`)
        .join('')}</div>
    </div>
    <div class="m-ctx" title="上下文窗口">${ctxWindow ? fmtTokens(ctxWindow) : '—'}</div>
    <div class="m-price" title="估算单价（输入 / 输出，USD / 百万 token）">
      ${price.in != null ? `$${Number(price.in).toFixed(2)}` : '—'}<br/>${price.out != null ? `$${Number(price.out).toFixed(2)}` : '—'}
    </div>
    <div class="m-actions">
      <button class="btn ghost sm" type="button" data-test-model="${escapeHtml(model.id)}" data-test-provider="${escapeHtml(provider.id)}">测试</button>
    </div>
  </div>`;
}

function roleCardsHtml() {
  const roleKeys = Object.keys(s.roles);
  if (!roleKeys.length) {
    return `<div class="empty" style="grid-column:1/-1;padding:26px">
      <div class="empty-icon">${icon('layers')}</div>
      <div class="empty-title">未获取到角色链路</div>
      <div class="empty-desc">后端 /api/models 未返回 roles 字段，或当前服务尚未加载模型目录。</div>
    </div>`;
  }
  return roleKeys
    .map((roleKey) => {
      const meta = ROLE_LABELS[roleKey] || { label: roleKey, desc: '' };
      const chain = chainFor(roleKey);
      return `<div class="role-card">
        <div class="r-head">
          <span class="r-name">${escapeHtml(meta.label)}</span>
          <span class="r-key">${escapeHtml(roleKey)}</span>
        </div>
        <div class="chain-flow">${chain.length
          ? chain
              .map((node, index) => {
                const providerId = node.providerId || node.provider?.id || node[0];
                const modelId = node.modelId || node.model?.id || node[1];
                const provider = s.providers.find((p) => p.id === providerId);
                const restricted = Boolean(provider?.restricted);
                return `${index > 0 ? '<span class="chain-arrow">→</span>' : ''}
                  <span class="chain-node ${index === 0 ? 'primary' : ''} ${restricted ? 'restricted' : ''}" title="${escapeHtml(`${providerId}:${modelId}`)}">
                    <span class="cn-provider"><span class="dot" style="background:${escapeHtml(provider?.accent || '#8b7bff')}"></span>${escapeHtml(provider?.name || providerId)}</span>
                    <span class="cn-model">${escapeHtml(modelId)}</span>
                  </span>`;
              })
              .join('')
          : '<span class="hint">当前档位无候选模型</span>'}</div>
        <div class="hint mt-8">${escapeHtml(meta.desc)}${chain.length > 1 ? ` · ${chain.length} 级降级` : ''}</div>
      </div>`;
    })
    .join('');
}

function chainFor(roleKey) {
  const value = s.roles?.[roleKey];
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (Array.isArray(value[s.profile])) return value[s.profile];
  if (Array.isArray(value[s.defaultProfile])) return value[s.defaultProfile];
  const first = Object.values(value).find((v) => Array.isArray(v));
  return first || [];
}

/* ---------------- 交互 ---------------- */
function bindPage() {
  rootEl.querySelector('#mdl-refresh')?.addEventListener('click', () => refreshHealth());
  rootEl.querySelector('#mdl-test')?.addEventListener('click', () => openTestModal());
  rootEl.querySelectorAll('[data-profile]').forEach((btn) => {
    btn.addEventListener('click', () => switchProfile(btn.getAttribute('data-profile')));
  });
  rootEl.querySelectorAll('[data-refresh]').forEach((btn) => {
    btn.addEventListener('click', () => refreshHealth(btn.getAttribute('data-refresh')));
  });
  rootEl.querySelectorAll('[data-test-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const providerId = btn.getAttribute('data-test-provider');
      const modelId = btn.getAttribute('data-test-model');
      openTestModal(providerId, modelId);
    });
  });
}

function openTestModal(presetProvider, presetModel) {
  const providerOptions = s.providers
    .map((p) => {
      const models = asList(p, 'models');
      return `<option value="${escapeHtml(p.id)}" ${p.id === presetProvider ? 'selected' : ''}>${escapeHtml(p.name || p.id)}${p.restricted ? '（受限）' : ''}</option>`;
    })
    .join('');

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field">
        <label class="label">供应商</label>
        <select class="select" name="providerId">${providerOptions}</select>
      </div>
      <div class="field">
        <label class="label">模型</label>
        <select class="select" name="modelId"></select>
      </div>
      <div class="field span-2">
        <label class="label">测试提示词</label>
        <textarea class="textarea" name="prompt" rows="3" placeholder="例如：用一句话说明你能做什么。">用一句话介绍你自己，并说明你最擅长的任务类型。</textarea>
      </div>
    </div>
    <div class="studio-notice info">
      ${icon('info')}
      <div>该测试会真实调用上游模型（会产生少量 token 费用）；Claude 分组受限，直连预期返回 403，将展示真实错误信息。</div>
    </div>
    <div class="divider"></div>
    <div id="mdl-test-output"></div>`;

  const providerSelect = body.querySelector('[name="providerId"]');
  const modelSelect = body.querySelector('[name="modelId"]');
  const output = body.querySelector('#mdl-test-output');

  const fillModels = (preferModel) => {
    const provider = s.providers.find((p) => p.id === providerSelect.value);
    const models = asList(provider, 'models');
    modelSelect.innerHTML = models
      .map((m) => `<option value="${escapeHtml(m.id)}" ${m.id === preferModel ? 'selected' : ''}>${escapeHtml(m.label || m.id)}</option>`)
      .join('');
    if (!models.length) modelSelect.innerHTML = `<option value="">该供应商暂无模型</option>`;
  };
  providerSelect.addEventListener('change', () => fillModels());
  fillModels(presetModel);

  modal({
    title: '单模型测试',
    body,
    width: 600,
    actions: [
      { label: '关闭', cls: 'ghost' },
      {
        label: '发起测试',
        cls: 'primary',
        onClick: async () => {
          const providerId = providerSelect.value;
          const modelId = modelSelect.value;
          const prompt = body.querySelector('[name="prompt"]').value.trim();
          if (!providerId || !modelId) {
            toast('请选择供应商与模型', 'warn');
            return false;
          }
          if (!prompt) {
            toast('请输入测试提示词', 'warn');
            return false;
          }
          output.innerHTML = `<div class="studio-loading" style="padding:20px">${ui.spinner()}<span>正在调用 ${escapeHtml(providerId)} · ${escapeHtml(modelId)}…</span></div>`;
          try {
            const result = await api.post('/api/models/test', { providerId, modelId, prompt });
            if (disposed) return false;
            if (result?.ok === false) {
              output.innerHTML = `<div class="studio-notice danger">${icon('alert')}<div>调用失败：${escapeHtml(result.error || '未知错误')}</div></div>`;
            } else {
              const usage = result?.usage || {};
              output.innerHTML = `
                <div class="row wrap gap-sm mb-8">
                  ${ui.badge('调用成功', 'ok')}
                  <span class="badge neutral">延迟 ${escapeHtml(fmtMs(result?.latencyMs))}</span>
                  ${usage.totalTokens != null ? `<span class="badge neutral">token ${escapeHtml(fmtTokens(usage.totalTokens))}</span>` : ''}
                  ${usage.promptTokens != null ? `<span class="badge neutral">输入 ${escapeHtml(fmtTokens(usage.promptTokens))}</span>` : ''}
                  ${usage.completionTokens != null ? `<span class="badge neutral">输出 ${escapeHtml(fmtTokens(usage.completionTokens))}</span>` : ''}
                </div>
                <div class="test-reply"><div class="md">${result?.reply ? safeMd(result.reply) : '<span class="muted">（空回复）</span>'}</div></div>`;
            }
            toast('模型测试完成', 'ok', { timeout: 1600 });
          } catch (err) {
            output.innerHTML = `<div class="studio-notice danger">${icon('alert')}<div>测试失败：${escapeHtml(err.message)}</div></div>`;
            toast('模型测试失败', 'err');
          }
          return false;
        },
      },
    ],
  });
  setTimeout(() => body.querySelector('[name="prompt"]')?.focus(), 30);
}

/* ---------------- 工具 ---------------- */
function profileLabel(id) {
  return s.profiles.find((p) => p.id === id)?.label || id;
}

function fmtMs(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)}ms`;
}

function fmtTokens(v) {
  const n = Number(v) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function fmtAgo(input) {
  if (!input) return '—';
  const diff = Date.now() - new Date(input).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '刚刚';
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
  return `${Math.floor(diff / 86400_000)} 天前`;
}

function safeMd(text) {
  // 复用 core 的 md 会引入额外 import；此处做最小安全转换：转义 + 换行
  return escapeHtml(String(text ?? '')).replace(/\r?\n/g, '<br/>');
}

/* ---------------- 入口 ---------------- */
export async function mount(root, ctx) {
  rootEl = root;
  ctxRef = ctx || null;
  disposed = false;
  ensureCss(CSS);
  s.loading = true;
  s.error = null;
  s.providers = [];
  s.roles = null;
  s.refreshingAll = false;
  s.refreshingProvider = null;
  s.profile = state.profile || state.settings?.routingProfile || 'balanced';
  render();
  await loadModels();
  return () => {
    disposed = true;
    rootEl = null;
    ctxRef = null;
  };
}
