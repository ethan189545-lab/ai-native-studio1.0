/**
 * overview.js — 公司运转台（T8 cockpit-ui）
 *
 * 产品最终形态的首页：多 Agent 组织视图 + 本机/云电脑 + 联网搜索 + 消息集成。
 * 视觉对标 Phoenix Tree AI 截图：深色底、橙色高亮、玻璃拟态卡片、发光 SVG 连接线。
 *
 * 数据来源（并行加载，单卡片独立降级；T7 未就绪时优雅显示空态/错误态，不崩溃）：
 *  - GET /api/cockpit         公司聚合（company / system / ceo / agents / edges / tasks / timeline / stats）
 *  - GET /api/machine/local   本机 CPU/内存/磁盘/工作目录/ADB
 *  - GET /api/machine/hosts   云电脑 / 远程主机列表
 *  - GET /api/integrations    飞书 / 企业微信 / 通用 webhook + 联网搜索状态
 *  - GET /api/search?q=       联网搜索（用户主动触发）
 *
 * cockpit + local 每 30s 轮询，页面卸载时清理 timer / ResizeObserver / 事件监听。
 * 全部中文 UI；三态齐全（加载骨架 / 真实空态 / 错误+重试）；不使用假数据。
 */

import {
  api,
  ui,
  el,
  fmt,
  md,
  state,
  escapeHtml,
  icon,
  toast,
  modal,
  confirmDialog,
  ensureCss,
  navigate,
} from './core.js';

const POLL_MS = 30_000;
const PREFILL_KEY = 'ans.console.prefill';
const LAST_KEY = 'ans.console.last';

const AGENT_ACCENTS = ['#ff8a4c', '#ffb36b', '#5ad1c8', '#6cb8ff', '#c7a4ff', '#ff9fc4'];

const DEFAULT_TABS = [
  { id: 'all', label: '总览' },
  { id: 'ecommerce', label: '电商' },
  { id: 'content', label: '内容' },
  { id: 'opensource', label: '开源' },
  { id: 'invest', label: '投资' },
  { id: 'ai', label: 'AI 工作', action: 'scroll-org' },
  { id: 'todo', label: '待办', action: 'scroll-tasks' },
];

const TYPE_LABELS = {
  run: '运行',
  tool: '工具',
  approval: '审批',
  feedback: '反馈',
  eval: '评测',
  integration: '集成',
  memory: '记忆',
  knowledge: '知识库',
};

const TASK_STATUS = {
  done: { tone: 'ok', label: '已完成' },
  success: { tone: 'ok', label: '已完成' },
  running: { tone: 'info', label: '运行中', pulse: true },
  queued: { tone: 'neutral', label: '排队中' },
  pending: { tone: 'neutral', label: '待开始' },
  awaiting_approval: { tone: 'warn', label: '待审批' },
  error: { tone: 'err', label: '失败' },
  failed: { tone: 'err', label: '失败' },
  canceled: { tone: 'neutral', label: '已取消' },
  cancelled: { tone: 'neutral', label: '已取消' },
};

/** 内联 SVG 图标路径（Agent 业务角色 + CEO），不依赖 index.html 图标雪碧图 */
const AGENT_GLYPHS = {
  cart: '<path d="M3 4h2l2.1 9.6a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L20.5 8H6"/><circle cx="10" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/>',
  ecommerce: '<path d="M3 4h2l2.1 9.6a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L20.5 8H6"/><circle cx="10" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/>',
  pen: '<path d="M4 20l4-1L18.6 8.4a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M13.5 6.5l3 3"/>',
  content: '<path d="M4 20l4-1L18.6 8.4a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M13.5 6.5l3 3"/>',
  code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>',
  opensource: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>',
  chart: '<path d="M4 19V5M4 19h16"/><path d="M8.5 16v-5M13 16V8M17.5 16v-3"/>',
  invest: '<path d="M4 19V5M4 19h16"/><path d="M8.5 16v-5M13 16V8M17.5 16v-3"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h5.5v18H6a2 2 0 0 1-2-2V5z"/><path d="M20 5a2 2 0 0 0-2-2h-2.5v18H18a2 2 0 0 0 2-2V5z"/><path d="M7 7h2.5M7 10h2.5"/>',
  ops: '<path d="M4 5a2 2 0 0 1 2-2h5.5v18H6a2 2 0 0 1-2-2V5z"/><path d="M20 5a2 2 0 0 0-2-2h-2.5v18H18a2 2 0 0 0 2-2V5z"/><path d="M7 7h2.5M7 10h2.5"/>',
  knowledge: '<path d="M4 5a2 2 0 0 1 2-2h5.5v18H6a2 2 0 0 1-2-2V5z"/><path d="M20 5a2 2 0 0 0-2-2h-2.5v18H18a2 2 0 0 0 2-2V5z"/>',
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z"/>',
  assistant: '<rect x="5" y="7" width="14" height="12" rx="3.2"/><path d="M12 3v4M8.6 12h.01M15.4 12h.01M9 15.5h6"/>',
  bot: '<rect x="5" y="7" width="14" height="12" rx="3.2"/><path d="M12 3v4M8.6 12h.01M15.4 12h.01M9 15.5h6"/>',
  crown: '<path d="M4 17.5h16"/><path d="M5.6 14.6L4 7l5 3 3-4.6L15 10l5-3-1.6 7.6z"/>',
  zap: '<path d="M3 4h2l2.1 9.6a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L20.5 8H6"/><circle cx="10" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/>',
  edit: '<path d="M4 20l4-1L18.6 8.4a2.1 2.1 0 0 0-3-3L5 16l-1 4z"/><path d="M13.5 6.5l3 3"/>',
  activity: '<path d="M4 19V5M4 19h16"/><path d="M8.5 16v-5M13 16V8M17.5 16v-3"/>',
  settings: '<path d="M4 5a2 2 0 0 1 2-2h5.5v18H6a2 2 0 0 1-2-2V5z"/><path d="M20 5a2 2 0 0 0-2-2h-2.5v18H18a2 2 0 0 0 2-2V5z"/><path d="M7 7h2.5M7 10h2.5"/>',
  chat: '<rect x="5" y="7" width="14" height="12" rx="3.2"/><path d="M12 3v4M8.6 12h.01M15.4 12h.01M9 15.5h6"/>',
  ceo: '<path d="M4 17.5h16"/><path d="M5.6 14.6L4 7l5 3 3-4.6L15 10l5-3-1.6 7.6z"/>',
};

let S = null;

/* ============================== 入口 ============================== */

export async function mount(root, ctx = {}) {
  ensureCss('/css/overview.css');

  S = {
    root,
    ctx,
    disposed: false,
    cockpit: null,
    cockpitError: null,
    cockpitLoading: true,
    local: null,
    localError: null,
    localLoading: true,
    hosts: null,
    hostsError: null,
    hostsLoading: true,
    hostTests: Object.create(null),
    integrations: null,
    integrationsError: null,
    integrationsLoading: true,
    intTests: Object.create(null),
    search: { query: '', loading: false, error: null, data: null },
    filter: 'all',
    clockTimer: null,
    pollTimer: null,
    resizeObserver: null,
    resizeFrame: null,
    lastSyncAt: null,
  };

  root.innerHTML = shellHtml();
  bindEvents();
  startClock();
  renderAll();
  observeResize();

  // 并行加载；每个请求独立降级，绝不让整页挂掉
  await Promise.allSettled([loadCockpit(), loadLocal(), loadHosts(), loadIntegrations()]);
  if (!S || S.disposed) return cleanup;

  startPolling();
  drawLinks();
  return cleanup;
}

function cleanup() {
  if (!S) return;
  const snapshot = S;
  S.disposed = true;
  stopPolling(snapshot);
  if (snapshot.clockTimer) clearInterval(snapshot.clockTimer);
  if (snapshot.resizeFrame) cancelAnimationFrame(snapshot.resizeFrame);
  try {
    snapshot.resizeObserver?.disconnect();
  } catch {
    /* noop */
  }
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('resize', scheduleDrawLinks);
  S = null;
}

/* ============================== 小工具 ============================== */

function q(selector) {
  return S?.root?.querySelector(selector) || null;
}

function qa(selector) {
  return S?.root?.querySelectorAll(selector) || [];
}

function readLocal(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeLocal(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    /* 隐私模式下 localStorage 可能不可用 */
  }
}

function humanizeError(err, prefix = '') {
  const message = String(err?.message || err || '').trim();
  const head = prefix ? prefix + '：' : '';
  if (!message) return head + '未知错误';
  if (/HTTP 404/.test(message)) return head + '接口暂未就绪（HTTP 404），后端集成模块完成后会自动生效';
  if (/HTTP 5\d\d/.test(message)) return head + '后端服务异常，请稍后重试';
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|net::ERR/i.test(message)) {
    return head + '网络请求失败，无法连接后端服务，请确认 node server.mjs 仍在运行';
  }
  return head + message;
}

function safeAccent(value, fallback) {
  const text = String(value || '').trim();
  return /^#[0-9a-f]{3,8}$/i.test(text) ? text : fallback;
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, n));
}

function bytesToGB(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n / 1024 ** 3;
}

function gbText(gb, digits = 1) {
  if (!Number.isFinite(gb)) return '—';
  return `${gb.toFixed(gb >= 100 ? 0 : digits)} GB`;
}

const AGENT_ID_ICONS = { ecommerce: 'cart', content: 'pen', opensource: 'code', invest: 'chart', ops: 'book', assistant: 'spark', ceo: 'crown' };

function agentGlyphFor(agent, size = 18) {
  const id = String(agent?.id || '').toLowerCase();
  const key = AGENT_ID_ICONS[id] || String(agent?.icon || '').toLowerCase() || 'spark';
  return agentGlyph(key, size);
}

function agentGlyph(name, size = 18) {
  const key = String(name || '').toLowerCase();
  const path = AGENT_GLYPHS[key] || AGENT_GLYPHS.spark;
  return `<svg class="ov-glyph" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function statusMeta(status) {
  const raw = String(status || 'online').toLowerCase();
  const map = {
    online: { tone: 'ok', label: '在线' },
    running: { tone: 'ok', label: '运行中' },
    busy: { tone: 'warn', label: '忙碌' },
    idle: { tone: 'info', label: '待命' },
    offline: { tone: 'neutral', label: '离线' },
    error: { tone: 'err', label: '异常' },
  };
  return map[raw] || { tone: 'info', label: raw || '未知' };
}

function taskStatusMeta(status) {
  return TASK_STATUS[String(status || '').toLowerCase()] || { tone: 'neutral', label: status || '未知' };
}

function modelBadge(providerId, modelId) {
  const provider = String(providerId || '').trim();
  const model = String(modelId || '').trim();
  if (!provider && !model) return '';
  const label = provider + (model ? ' · ' + model : '');
  return `<span class="ov-model" title="${escapeHtml(label)}"><span class="dot"></span>${escapeHtml(provider || '模型')}${model ? `<span class="ov-model-id">${escapeHtml(model)}</span>` : ''}</span>`;
}

function errorBlock(message, { retry = '', label = '加载失败' } = {}) {
  return `<div class="ov-error">
    ${icon('alert')}
    <div class="ov-error-main">
      <div class="ov-error-title">${escapeHtml(label)}</div>
      <div class="ov-error-desc">${escapeHtml(message)}</div>
    </div>
    ${retry ? `<button class="btn ghost sm" type="button" data-ov-retry="${escapeHtml(retry)}">重试</button>` : ''}
  </div>`;
}

function emptyBlock({ iconName = 'spark', title = '暂无数据', desc = '', actionHtml = '' }) {
  return `<div class="ov-empty">
    <span class="ov-empty-ic">${icon(iconName)}</span>
    <div class="ov-empty-main">
      <div class="ov-empty-title">${escapeHtml(title)}</div>
      ${desc ? `<div class="ov-empty-desc">${escapeHtml(desc)}</div>` : ''}
    </div>
    ${actionHtml ? `<div class="ov-empty-actions">${actionHtml}</div>` : ''}
  </div>`;
}

function skeletonLines(widths, height = 12) {
  return `<div class="ov-skeleton-wrap">${widths.map((w) => ui.skeleton(w, height)).join('')}</div>`;
}

/* ============================== 页面骨架 ============================== */

function tabsHtml() {
  return DEFAULT_TABS.map((tab) => {
    const active = tab.id === 'all' ? ' active' : '';
    return `<button class="ov-tab${active}" type="button" data-ov-tab="${tab.id}">${escapeHtml(tab.label)}</button>`;
  }).join('');
}

function shellHtml() {
  return `
  <div class="page ov-page">
    <header class="ov-hero">
      <div class="ov-hero-glow" aria-hidden="true"></div>
      <div class="ov-brand">
        <div class="ov-logo" aria-hidden="true">AN</div>
        <div class="ov-brand-text">
          <div class="ov-eyebrow">
            <span>AI Native Studio</span>
            <span class="ov-live"><span class="dot ok pulse"></span>LIVE</span>
          </div>
          <h1 class="ov-title">公司运转台</h1>
          <p class="ov-tagline">多 Agent 组织 · 本机与云电脑 · 联网研究 · 消息集成，一屏掌握公司运转。</p>
        </div>
      </div>
      <div class="ov-status">
        <div class="ov-online" id="ov-online" title="在岗 Agent 数">
          <span class="dot ok pulse"></span><b>—</b><span>/—</span><em>Agent 在岗</em>
        </div>
        <div class="ov-clock" title="Asia/Shanghai 实时时钟">
          <div class="ov-clock-time" id="ov-clock-time">--:--:--</div>
          <div class="ov-clock-date" id="ov-clock-date">Asia/Shanghai</div>
        </div>
        <div class="ov-badges" id="ov-badges"></div>
      </div>
    </header>

    <div class="ov-tabsbar">
      <nav class="ov-tabs" id="ov-tabs" aria-label="公司视图筛选">${tabsHtml()}</nav>
      <div class="ov-tabsbar-meta">
        <span class="ov-updated" id="ov-updated">正在同步…</span>
        <button class="icon-btn" id="ov-refresh" type="button" title="刷新运转台数据">${icon('refresh')}</button>
      </div>
    </div>

    <div class="ov-layout">
      <div class="ov-main">
        <section class="ov-panel ov-org" id="ov-org">
          <div class="ov-ph">
            <div class="ov-ph-title">${icon('users')} 组织视图 <span class="ov-ph-sub">CEO 居中调度 · 6 个专业 Agent 实时协作</span></div>
            <div class="ov-ph-meta" id="ov-org-meta"></div>
          </div>
          <div class="ov-org-stage" id="ov-org-stage">
            <svg class="ov-links" id="ov-links" aria-hidden="true" focusable="false"></svg>
            <div class="ov-org-body" id="ov-org-body">${orgSkeletonHtml()}</div>
          </div>
        </section>

        <div class="ov-bottom">
          <section class="ov-panel ov-tasks" id="ov-tasks">
            <div class="ov-ph">
              <div class="ov-ph-title">${icon('layers')} 任务 <span class="ov-ph-sub" id="ov-tasks-sub">最近运行</span></div>
              <button class="ov-link-btn" type="button" data-ov-go="console">去工作台 ${icon('arrow-right')}</button>
            </div>
            <div id="ov-tasks-body">${cardSkeletonHtml()}</div>
          </section>

          <section class="ov-panel ov-timeline" id="ov-timeline">
            <div class="ov-ph">
              <div class="ov-ph-title">${icon('activity')} Agent 动态 <span class="ov-ph-sub">运行 / 工具 / 审批</span></div>
              <span class="ov-ph-meta" id="ov-timeline-meta"></span>
            </div>
            <div id="ov-timeline-body">${cardSkeletonHtml()}</div>
          </section>
        </div>
      </div>

      <aside class="ov-side" aria-label="算力、搜索与集成">
        <section class="ov-panel ov-local" id="ov-local">
          <div class="ov-ph">
            <div class="ov-ph-title">${icon('cpu')} 本机电脑</div>
            <span class="ov-ph-meta" id="ov-local-badge"></span>
          </div>
          <div id="ov-local-body">${cardSkeletonHtml({ rows: 3 })}</div>
        </section>

        <section class="ov-panel ov-hosts" id="ov-hosts">
          <div class="ov-ph">
            <div class="ov-ph-title">${icon('globe')} 云电脑 / 远程主机</div>
            <button class="btn ghost sm" type="button" id="ov-host-add">${icon('plus')}添加</button>
          </div>
          <div id="ov-hosts-body">${cardSkeletonHtml({ rows: 2 })}</div>
        </section>

        <section class="ov-panel ov-search" id="ov-search">
          <div class="ov-ph">
            <div class="ov-ph-title">${icon('search')} 联网搜索</div>
            <span class="ov-ph-meta" id="ov-search-meta">多引擎</span>
          </div>
          <form class="ov-search-form" id="ov-search-form" autocomplete="off">
            <input class="input ov-search-input" id="ov-search-input" type="search" placeholder="搜索资料 / 竞品 / 新闻…" spellcheck="false" />
            <button class="btn primary" id="ov-search-btn" type="submit">${icon('search')}搜索</button>
          </form>
          <div id="ov-search-body" class="ov-search-body">
            <div class="ov-search-idle">
              <div class="ov-hint">输入关键词后由后端多引擎真实联网检索（360 / 百度 / Bing 自动回退），结果可一键交给 AI 深入研究。</div>
              <div class="ov-chips">
                <button class="chip" type="button" data-ov-search-chip="AI Agent 2026 趋势">AI Agent 趋势</button>
                <button class="chip" type="button" data-ov-search-chip="DeepSeek 最新模型">DeepSeek 最新模型</button>
                <button class="chip" type="button" data-ov-search-chip="企业微信 群机器人 webhook">企业微信 webhook</button>
              </div>
            </div>
          </div>
        </section>

        <section class="ov-panel ov-integrations" id="ov-integrations">
          <div class="ov-ph">
            <div class="ov-ph-title">${icon('link')} 消息集成</div>
            <button class="ov-link-btn" type="button" data-ov-go="settings">去设置 ${icon('arrow-right')}</button>
          </div>
          <div id="ov-integrations-body">${cardSkeletonHtml({ rows: 3 })}</div>
        </section>
      </aside>
    </div>
  </div>`;
}

function cardSkeletonHtml({ rows = 2 } = {}) {
  return `<div class="ov-card-skeleton">${Array.from({ length: rows }, () => `<div class="ov-card-skeleton-row">${ui.skeleton('46%', 12)}${ui.skeleton('100%', 8)}${ui.skeleton('72%', 8)}</div>`).join('')}</div>`;
}

function orgSkeletonHtml() {
  const cardSkeleton = Array.from({ length: 6 }, () => `
    <div class="ov-agent ov-agent-skeleton">
      <div class="row gap-sm">${ui.skeleton(34, 34)}${ui.skeleton('58%', 12)}</div>
      ${ui.skeleton('42%', 22)}
      ${ui.skeleton('100%', 8)}
      ${ui.skeleton('70%', 8)}
    </div>`).join('');
  return `<div class="ov-ceo ov-ceo-skeleton">${ui.skeleton(40, 40)}<div class="col" style="flex:1">${ui.skeleton('40%', 14)}${ui.skeleton('72%', 10)}</div></div>
    <div class="ov-agents">${cardSkeleton}</div>`;
}

/* ============================== 事件 ============================== */

function bindEvents() {
  q('#ov-tabs')?.addEventListener('click', onTabClick);
  q('#ov-refresh')?.addEventListener('click', () => reloadAll({ manual: true }));
  q('#ov-search-form')?.addEventListener('submit', onSearchSubmit);
  q('#ov-host-add')?.addEventListener('click', openAddHostModal);
  q('#ov-search-body')?.addEventListener('click', onSearchBodyClick);
  q('#ov-org-body')?.addEventListener('click', onOrgClick);
  q('#ov-tasks-body')?.addEventListener('click', onTasksClick);
  q('#ov-hosts-body')?.addEventListener('click', onHostsClick);
  q('#ov-integrations-body')?.addEventListener('click', onIntegrationsClick);
  q('#ov-local-body')?.addEventListener('click', onGenericClick);
  q('#ov-timeline-body')?.addEventListener('click', onGenericClick);
  q('#ov-badges')?.addEventListener('click', onGenericClick);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('resize', scheduleDrawLinks);
}

function onGenericClick(event) {
  const go = event.target.closest('[data-ov-go]');
  if (go) {
    goToConsole(go.getAttribute('data-ov-go'));
    return;
  }
  const retry = event.target.closest('[data-ov-retry]');
  if (retry) retrySource(retry.getAttribute('data-ov-retry'));
}

function onTabClick(event) {
  const button = event.target.closest('[data-ov-tab]');
  if (!button || !S) return;
  const id = button.getAttribute('data-ov-tab') || 'all';
  const tab = DEFAULT_TABS.find((item) => item.id === id) || DEFAULT_TABS[0];

  qa('[data-ov-tab]').forEach((node) => node.classList.toggle('active', node.getAttribute('data-ov-tab') === id));

  if (tab.action === 'scroll-org') {
    q('#ov-org')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (tab.action === 'scroll-tasks') {
    q('#ov-tasks')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    q('#ov-tasks')?.classList.add('ov-flash');
    setTimeout(() => q('#ov-tasks')?.classList.remove('ov-flash'), 900);
    return;
  }

  S.filter = id;
  applyFilter();
  if (id !== 'all') {
    const card = q(`.ov-agent[data-agent="${id}"]`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function applyFilter() {
  const filter = S?.filter || 'all';
  qa('.ov-agent').forEach((card) => {
    const match = filter === 'all' || card.getAttribute('data-agent') === filter;
    card.classList.toggle('ov-dim', !match);
    card.classList.toggle('ov-focus', !match ? false : filter !== 'all');
  });
}

function onOrgClick(event) {
  const assign = event.target.closest('[data-ov-assign]');
  if (assign) {
    assignAgent(assign.getAttribute('data-ov-assign'));
    return;
  }
  const go = event.target.closest('[data-ov-go]');
  if (go) goToConsole(go.getAttribute('data-ov-go'));
}

function onTasksClick(event) {
  const retry = event.target.closest('[data-ov-retry]');
  if (retry) {
    retrySource(retry.getAttribute('data-ov-retry'));
    return;
  }
  const go = event.target.closest('[data-ov-go]');
  if (go) {
    goToConsole(go.getAttribute('data-ov-go'));
    return;
  }
  const task = event.target.closest('[data-ov-task]');
  if (task) openTask(task.getAttribute('data-ov-task'));
}

function onSearchBodyClick(event) {
  const chip = event.target.closest('[data-ov-search-chip]');
  if (chip) {
    const input = q('#ov-search-input');
    if (input) input.value = chip.getAttribute('data-ov-search-chip') || '';
    runSearch();
    return;
  }
  const research = event.target.closest('[data-ov-research]');
  if (research) {
    const url = research.getAttribute('data-ov-research') || '';
    const title = research.getAttribute('data-ov-research-title') || '';
    const goal = `请联网深入研究这条资料，并给出结论、关键事实与引用来源：\n标题：${title}\n链接：${url}`;
    prefillConsole(goal, '已把该资料交给 AI 研究（工作台已预填目标）');
    return;
  }
  const digest = event.target.closest('[data-ov-digest]');
  if (digest) sendSearchDigest();
}

function onHostsClick(event) {
  const retry = event.target.closest('[data-ov-retry]');
  if (retry) {
    retrySource(retry.getAttribute('data-ov-retry'));
    return;
  }
  const test = event.target.closest('[data-ov-host-test]');
  if (test) {
    testHost(test.getAttribute('data-ov-host-test'));
    return;
  }
  const del = event.target.closest('[data-ov-host-del]');
  if (del) removeHost(del.getAttribute('data-ov-host-del'));
}

function onIntegrationsClick(event) {
  const retry = event.target.closest('[data-ov-retry]');
  if (retry) {
    retrySource(retry.getAttribute('data-ov-retry'));
    return;
  }
  const test = event.target.closest('[data-ov-int-test]');
  if (test) {
    testIntegration(test.getAttribute('data-ov-int-test'));
    return;
  }
  if (event.target.closest('[data-ov-int-all]')) {
    testAllNotifications();
    return;
  }
  if (event.target.closest('[data-ov-int-guide]')) {
    openIntegrationGuide();
    return;
  }
  if (event.target.closest('[data-ov-int-config]')) {
    openIntegrationConfig();
    return;
  }
  const go = event.target.closest('[data-ov-go]');
  if (go) goToConsole(go.getAttribute('data-ov-go'));
}

function onVisibilityChange() {
  if (!S || S.disposed) return;
  if (!document.hidden) {
    // 回到前台时静默补一次数据（不打扰）
    loadCockpit({ quiet: true });
    loadLocal({ quiet: true });
  }
}

/* ============================== 数据加载 ============================== */

async function loadCockpit({ quiet = false } = {}) {
  if (!S || S.disposed) return;
  if (!quiet || !S.cockpit) S.cockpitLoading = true;
  if (!quiet) renderOrg();
  try {
    const data = await api.get('/api/cockpit');
    if (!S || S.disposed) return;
    S.cockpit = data || null;
    S.cockpitError = null;
  } catch (err) {
    if (!S || S.disposed) return;
    S.cockpitError = humanizeError(err);
  } finally {
    if (!S || S.disposed) return;
    S.cockpitLoading = false;
    S.lastSyncAt = Date.now();
    renderHeader();
    renderOrg();
    renderTasks();
    renderTimeline();
    updateUpdated();
  }
}

async function loadLocal({ quiet = false } = {}) {
  if (!S || S.disposed) return;
  if (!quiet || !S.local) S.localLoading = true;
  try {
    const data = await api.get('/api/machine/local');
    if (!S || S.disposed) return;
    S.local = data || null;
    S.localError = null;
  } catch (err) {
    if (!S || S.disposed) return;
    S.localError = humanizeError(err);
  } finally {
    if (!S || S.disposed) return;
    S.localLoading = false;
    renderHeader();
    renderLocal();
  }
}

async function loadHosts() {
  if (!S || S.disposed) return;
  S.hostsLoading = true;
  renderHosts();
  try {
    const data = await api.get('/api/machine/hosts');
    if (!S || S.disposed) return;
    S.hosts = normalizeHosts(data);
    S.hostsError = null;
  } catch (err) {
    if (!S || S.disposed) return;
    S.hostsError = humanizeError(err);
  } finally {
    if (!S || S.disposed) return;
    S.hostsLoading = false;
    renderHeader();
    renderHosts();
  }
}

function normalizeHosts(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.hosts)) return data.hosts;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.list)) return data.list;
  return [];
}

async function loadIntegrations() {
  if (!S || S.disposed) return;
  S.integrationsLoading = true;
  renderIntegrations();
  try {
    const data = await api.get('/api/integrations');
    if (!S || S.disposed) return;
    S.integrations = data || null;
    S.integrationsError = null;
  } catch (err) {
    if (!S || S.disposed) return;
    S.integrationsError = humanizeError(err);
  } finally {
    if (!S || S.disposed) return;
    S.integrationsLoading = false;
    renderHeader();
    renderIntegrations();
  }
}

async function reloadAll({ manual = false } = {}) {
  if (!S || S.disposed) return;
  const button = q('#ov-refresh');
  button?.classList.add('ov-spinning');
  await Promise.allSettled([loadCockpit(), loadLocal(), loadHosts(), loadIntegrations()]);
  button?.classList.remove('ov-spinning');
  if (manual) toast('运转台数据已刷新', 'ok', { timeout: 1600 });
}

function retrySource(source) {
  if (!S || S.disposed) return;
  if (source === 'cockpit') loadCockpit();
  else if (source === 'local') loadLocal();
  else if (source === 'hosts') loadHosts();
  else if (source === 'integrations') loadIntegrations();
  else if (source === 'search') runSearch();
  else reloadAll();
}

/* ============================== 轮询 ============================== */

function startPolling() {
  if (!S || S.disposed) return;
  stopPolling(S);
  S.pollTimer = setInterval(() => {
    if (!S || S.disposed || document.hidden) return;
    loadCockpit({ quiet: true });
    loadLocal({ quiet: true });
  }, POLL_MS);
}

function stopPolling(snapshot = S) {
  if (snapshot?.pollTimer) {
    clearInterval(snapshot.pollTimer);
    snapshot.pollTimer = null;
  }
}

/* ============================== 时钟 / 同步时间 ============================== */

function startClock() {
  if (!S || S.disposed) return;
  const tick = () => {
    if (!S || S.disposed) return;
    const timeNode = q('#ov-clock-time');
    const dateNode = q('#ov-clock-date');
    if (!timeNode && !dateNode) return;
    const now = new Date();
    let time = '--:--:--';
    let date = 'Asia/Shanghai';
    try {
      time = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(now);
      const day = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
      }).format(now);
      date = `${day} · Asia/Shanghai`;
    } catch {
      time = now.toLocaleTimeString('zh-CN', { hour12: false });
      date = 'Asia/Shanghai';
    }
    if (timeNode) timeNode.textContent = time;
    if (dateNode) dateNode.textContent = date;
  };
  tick();
  S.clockTimer = setInterval(tick, 1000);
}

function updateUpdated() {
  const node = q('#ov-updated');
  if (!node) return;
  if (S?.cockpitLoading && !S.cockpit) {
    node.textContent = '正在同步…';
    return;
  }
  node.textContent = S?.lastSyncAt ? `更新于 ${new Date(S.lastSyncAt).toLocaleTimeString('zh-CN', { hour12: false })}` : '';
}

/* ============================== 顶部状态 ============================== */

function renderAll() {
  renderHeader();
  renderOrg();
  renderTasks();
  renderTimeline();
  renderLocal();
  renderHosts();
  renderSearch();
  renderIntegrations();
  updateUpdated();
}

function localSnapshot() {
  if (S?.local) return { data: S.local, source: 'local' };
  const sys = S?.cockpit?.system;
  if (sys) {
    return {
      source: 'cockpit',
      data: {
        hostname: sys.hostname,
        platform: sys.platform,
        cpu: { model: '', cores: 0, logical: 0, loadPct: sys.cpuLoadPct },
        memory: { totalBytes: Number(sys.memTotalGB) * 1024 ** 3 || null, usedPct: sys.memUsedPct },
        disks: sys.disks || [],
        uptimeSec: sys.uptimeSec,
        workspaceDir: sys.workspaceDir,
        adb: sys.adb || null,
        topProcesses: sys.topProcesses || [],
      },
    };
  }
  const sysState = state?.system;
  if (sysState) {
    return {
      source: 'shell',
      data: {
        hostname: sysState.hostname || '本机',
        platform: sysState.platform,
        workspaceDir: sysState.workspaceDir,
        node: sysState.node,
        adb: null,
        disks: [],
      },
    };
  }
  return null;
}

function renderHeader() {
  const company = S?.cockpit?.company || {};
  const agents = Array.isArray(S?.cockpit?.agents) ? S.cockpit.agents : [];
  const online = Number.isFinite(Number(company.onlineAgents))
    ? Number(company.onlineAgents)
    : agents.filter((agent) => agent && (agent.status === 'online' || agent.status === 'running' || !agent.status)).length;
  const total = Number.isFinite(Number(company.totalAgents)) ? Number(company.totalAgents) : agents.length || 7;

  const onlineNode = q('#ov-online');
  if (onlineNode) {
    if (S?.cockpit || !S?.cockpitLoading) {
      onlineNode.innerHTML = `<span class="dot ${S?.cockpitError && !S.cockpit ? 'warn' : 'ok'} pulse"></span><b>${S?.cockpit ? online : '—'}</b><span>/${S?.cockpit ? total : '—'}</span><em>Agent 在岗</em>`;
    } else {
      onlineNode.innerHTML = `<span class="dot info pulse"></span><b>—</b><span>/—</span><em>Agent 在岗</em>`;
    }
  }

  const badgesNode = q('#ov-badges');
  if (!badgesNode) return;
  const local = localSnapshot();
  const localPct = clampPercent(local?.data?.cpu?.loadPct);
  const hosts = Array.isArray(S?.hosts) ? S.hosts : null;
  const integrations = S?.integrations;
  const searchOk = integrations?.webSearch?.ok ?? integrations?.webSearch?.available ?? (integrations ? undefined : null);
  const configuredCount = integrations ? ['feishu', 'wecom', 'generic'].filter((kind) => integrationConfigured(integrations, kind)).length : null;

  const badges = [];
  if (local) {
    badges.push({
      tone: 'ok',
      label: localPct === null ? '本地 在线' : `本地 CPU ${Math.round(localPct)}%`,
      title: local.source === 'local' ? '本机信息来自 /api/machine/local' : '本机信息来自运转台聚合（/api/cockpit.system）',
    });
  } else if (S?.localError) {
    badges.push({ tone: 'err', label: '本地 不可用', title: S.localError });
  } else {
    badges.push({ tone: 'info', label: '本地 检测中', pulse: true });
  }

  // v1.3：本地 5 模型模式标识（MODEL_PROFILE=auto|local|cloud）
  const modelProfile = state?.health?.modelProfile;
  if (modelProfile === 'local') {
    const localCount = (state.health?.providers || []).filter((p) => p.local).length || 5;
    badges.push({
      tone: 'ok',
      label: `本地模型 ${localCount}`,
      title: '5 个本地 Ollama 模型已接管主页 5 个模型槽位（DeepSeek / ChatGPT / Claude / Gemini / Grok），数据不出本机',
    });
  } else if (modelProfile === 'cloud') {
    badges.push({ tone: 'neutral', label: '云端模型', title: '当前使用云端 / 自定义网关模型目录，可在 .env 设置 MODEL_PROFILE=local 切换本地模型' });
  }

  if (hosts) {
    badges.push({
      tone: hosts.length ? 'ok' : 'neutral',
      label: hosts.length ? `云 ${hosts.length} 台` : '云 未配置',
      title: hosts.length ? '已配置远程主机' : '尚未添加云电脑 / 远程主机',
    });
  } else if (S?.hostsError) {
    badges.push({ tone: 'warn', label: '云 不可用', title: S.hostsError });
  } else {
    badges.push({ tone: 'info', label: '云 检测中', pulse: true });
  }

  if (searchOk === true) badges.push({ tone: 'ok', label: '搜索 可用', title: '多引擎（360 / 百度 / Bing）联网搜索可用' });
  else if (searchOk === false) badges.push({ tone: 'warn', label: '搜索 不可用', title: '联网搜索暂不可用（可能无网络或后端未就绪）' });
  else badges.push({ tone: 'info', label: '搜索 检测中', pulse: true });

  if (configuredCount !== null) {
    badges.push({
      tone: configuredCount ? 'ok' : 'neutral',
      label: `集成 ${configuredCount}/3`,
      title: configuredCount ? '已配置消息集成渠道' : '未配置消息集成（飞书 / 企业微信 / 通用 webhook）',
    });
  } else if (S?.integrationsError) {
    badges.push({ tone: 'warn', label: '集成 不可用', title: S.integrationsError });
  } else {
    badges.push({ tone: 'info', label: '集成 检测中', pulse: true });
  }

  badgesNode.innerHTML = badges
    .map(
      (badge) =>
        `<span class="ov-badge ${badge.tone}" title="${escapeHtml(badge.title || '')}"><span class="dot ${badge.tone === 'ok' ? 'ok' : badge.tone === 'warn' ? 'warn' : badge.tone === 'err' ? 'err' : 'info'}${badge.pulse ? ' pulse' : ''}"></span>${escapeHtml(badge.label)}</span>`
    )
    .join('');
}

/* ============================== 组织视图 ============================== */

function orderedAgents(agents) {
  const edges = Array.isArray(S?.cockpit?.edges) ? S.cockpit.edges : [];
  const order = edges
    .filter((edge) => Array.isArray(edge) && String(edge[0]).toLowerCase() === 'ceo')
    .map((edge) => String(edge[1]));
  return agents
    .map((agent, index) => ({ agent, index }))
    .sort((a, b) => {
      const ai = order.indexOf(String(a.agent?.id));
      const bi = order.indexOf(String(b.agent?.id));
      const av = ai === -1 ? Number.MAX_SAFE_INTEGER : ai;
      const bv = bi === -1 ? Number.MAX_SAFE_INTEGER : bi;
      return av === bv ? a.index - b.index : av - bv;
    })
    .map((item) => item.agent);
}

function renderOrg() {
  const body = q('#ov-org-body');
  const meta = q('#ov-org-meta');
  if (!body) return;

  if (S?.cockpitLoading && !S.cockpit) {
    if (meta) meta.textContent = '正在同步组织状态…';
    return;
  }

  if (!S?.cockpit) {
    body.innerHTML = errorBlock(S?.cockpitError || '运转台数据暂不可用', {
      retry: 'cockpit',
      label: '组织视图加载失败',
    });
    clearLinks();
    if (meta) meta.textContent = '';
    return;
  }

  const ceo = S.cockpit.ceo || null;
  const agents = orderedAgents(Array.isArray(S.cockpit.agents) ? S.cockpit.agents.filter(Boolean) : []);

  if (!ceo && !agents.length) {
    body.innerHTML = emptyBlock({
      iconName: 'users',
      title: '暂无 Agent 组织数据',
      desc: '后端运转台聚合接口未返回 Agent 定义；稍后重试，或直接去工作台指派一个目标。',
      actionHtml: `<button class="btn soft sm" type="button" data-ov-go="console">去工作台</button>`,
    });
    clearLinks();
    if (meta) meta.textContent = '';
    return;
  }

  const stats = S.cockpit.stats || {};
  const company = S.cockpit.company || {};
  if (meta) {
    const parts = [];
    if (Number.isFinite(Number(stats.runs))) parts.push(`运行 ${fmt.num(stats.runs)}`);
    if (Number.isFinite(Number(stats.llmCalls))) parts.push(`模型调用 ${fmt.num(stats.llmCalls)}`);
    if (Number.isFinite(Number(stats.toolCalls))) parts.push(`工具 ${fmt.num(stats.toolCalls)}`);
    if (Number.isFinite(Number(stats.costUsd))) parts.push(`成本 ${fmt.money(stats.costUsd)}`);
    meta.textContent = parts.length ? parts.join(' · ') : company.tagline || '';
  }

  body.innerHTML = (ceo ? ceoHtml(ceo) : '') + `<div class="ov-agents" id="ov-agents">${agents.map(agentCardHtml).join('')}</div>`;
  applyFilter();
  scheduleDrawLinks();
}

function ceoHtml(ceo) {
  const status = statusMeta(ceo.status);
  const kpi = Array.isArray(ceo.kpi) ? ceo.kpi.filter((item) => item && item.label !== undefined) : [];
  const task = ceo.task ? String(ceo.task) : '等待指令';
  return `<article class="ov-ceo" id="ov-ceo" data-agent="ceo" style="--a:#ff8a4c">
    <div class="ov-ceo-orb" aria-hidden="true">${agentGlyphFor(ceo, 22)}</div>
    <div class="ov-ceo-main">
      <div class="ov-ceo-row">
        <span class="ov-ceo-name">${escapeHtml(ceo.name || 'CEO Agent')}</span>
        <span class="ov-ceo-tag">总控</span>
        ${modelBadge(ceo.providerId, ceo.modelId)}
        <span class="ov-state"><span class="dot ${status.tone} pulse"></span>${escapeHtml(status.label)}</span>
        ${ceo.headline ? `<span class="ov-ceo-headline">${escapeHtml(ceo.headline)}</span>` : ''}
      </div>
      <div class="ov-ceo-sub">${escapeHtml(ceo.subtitle || '整体调度 · 拆解目标')}</div>
      <div class="ov-ceo-kpis">
        ${kpi
          .slice(0, 3)
          .map(
            (item) =>
              `<span class="ov-kpi"><b>${escapeHtml(formatKpiValue(item.value))}</b><em>${escapeHtml(item.label)}</em></span>`
          )
          .join('')}
        <span class="ov-ceo-task" title="${escapeHtml(task)}">${escapeHtml(fmt.truncate(task, 42))}</span>
      </div>
    </div>
    <div class="ov-ceo-side">
      <div class="ov-ceo-last">${escapeHtml(fmt.timeAgo(ceo.lastActiveAt))}活跃</div>
      <button class="ov-assign" type="button" data-ov-assign="ceo">${icon('spark')} 派活</button>
    </div>
  </article>`;
}

function formatKpiValue(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? fmt.num(value) : fmt.num(value, 1);
  const text = String(value ?? '—');
  return text.length > 12 ? text.slice(0, 11) + '…' : text;
}

function agentCardHtml(agent, index) {
  const id = String(agent.id || agent.name || `agent-${index}`);
  const accent = safeAccent(agent.accent, AGENT_ACCENTS[index % AGENT_ACCENTS.length]);
  const status = statusMeta(agent.status);
  const kpi = Array.isArray(agent.kpi) ? agent.kpi.filter((item) => item && item.label !== undefined) : [];
  const primary = kpi[0] || { label: agent.runs !== undefined ? '运行次数' : '状态', value: agent.runs !== undefined ? agent.runs : status.label };
  const metrics = kpi.slice(1, 3).map((item) => ({ label: item.label, value: formatKpiValue(item.value) }));
  if (metrics.length < 2 && agent.runs !== undefined) metrics.push({ label: '运行', value: fmt.num(agent.runs) });
  if (metrics.length < 2 && agent.tokens !== undefined) metrics.push({ label: 'Tokens', value: fmt.tokens(agent.tokens) });
  if (metrics.length < 2 && agent.costUsd !== undefined) metrics.push({ label: '成本', value: fmt.money(agent.costUsd) });
  if (metrics.length < 2) metrics.push({ label: '状态', value: status.label });

  const task = agent.task ? String(agent.task) : '暂无进行中的任务';
  return `<article class="ov-agent" data-agent="${escapeHtml(id)}" style="--a:${escapeHtml(accent)}">
    <header class="ov-agent-head">
      <span class="ov-agent-ic">${agentGlyphFor(agent, 18)}</span>
      <span class="ov-agent-id">
        <span class="ov-agent-name" title="${escapeHtml(agent.name || id)}">${escapeHtml(agent.name || id)}</span>
        <span class="ov-agent-role" title="${escapeHtml(agent.subtitle || '')}">${escapeHtml(agent.subtitle || '专业 Agent')}</span>
      </span>
      <span class="ov-state ov-state-sm"><span class="dot ${status.tone}${status.tone === 'ok' ? ' pulse' : ''}"></span>${escapeHtml(status.label)}</span>
    </header>
    <div class="ov-agent-kpi">
      <b class="ov-agent-kpi-value">${escapeHtml(formatKpiValue(primary.value))}</b>
      <span class="ov-agent-kpi-label">${escapeHtml(primary.label)}</span>
    </div>
    <div class="ov-agent-metrics">
      ${metrics
        .slice(0, 2)
        .map(
          (metric) =>
            `<span class="ov-metric"><em>${escapeHtml(metric.label)}</em><b>${escapeHtml(metric.value)}</b></span>`
        )
        .join('')}
    </div>
    <div class="ov-agent-task" title="${escapeHtml(task)}">
      <span class="ov-agent-task-label">最近任务</span>
      <span class="ov-agent-task-text">${escapeHtml(fmt.truncate(task, 34))}</span>
    </div>
    <footer class="ov-agent-foot">
      <span class="ov-agent-last">${icon('clock')}${escapeHtml(fmt.timeAgo(agent.lastActiveAt))}活跃</span>
      <button class="ov-assign" type="button" data-ov-assign="${escapeHtml(id)}">${icon('spark')} 派活</button>
    </footer>
  </article>`;
}

function assignAgent(id) {
  if (!S || S.disposed) return;
  const key = String(id || '');
  const agents = Array.isArray(S.cockpit?.agents) ? S.cockpit.agents : [];
  const agent = key === 'ceo' ? S.cockpit?.ceo : agents.find((item) => String(item?.id) === key);
  if (!agent) {
    toast('未找到该 Agent 的信息', 'warn');
    return;
  }
  const role = agent.subtitle ? `（${agent.subtitle}）` : '';
  const task = agent.task ? `当前任务：${agent.task}。` : '';
  const goal = `作为「${agent.name || key}」${role}，请先巡检当前状态，${task}然后给出下一步可执行的三件事并开始执行第一件。`;
  prefillConsole(goal, `已跳转工作台，目标已预填（${agent.name || key}）`);
}

function prefillConsole(goal, message = '已跳转工作台并预填目标') {
  const text = String(goal || '').trim();
  if (!text) {
    goToConsole('console');
    return;
  }
  // console.js 目前只读取 #/console?goal=；同时写 localStorage 保持与 devices.js 一致的约定
  writeLocal(PREFILL_KEY, text);
  writeLocal(PREFILL_KEY + '.at', String(Date.now()));
  toast(message, 'ok', { timeout: 2400 });
  goToConsole(`console?goal=${encodeURIComponent(text)}`);
}

function goToConsole(target) {
  const page = String(target || 'console');
  const next = page.includes('?') || page.includes('/') ? page : page;
  try {
    if (typeof S?.ctx?.navigate === 'function') S.ctx.navigate(next);
    else if (typeof navigate === 'function') navigate(next);
  } catch {
    location.hash = '#/' + next.replace(/^\/+/, '');
  }
}

async function openTask(runId) {
  if (!runId) {
    goToConsole('console');
    return;
  }
  try {
    const data = await api.get(`/api/runs/${encodeURIComponent(runId)}`);
    const run = data?.run || data;
    if (run?.sessionId) {
      const last = { sessionId: run.sessionId, runId };
      writeLocal(LAST_KEY, JSON.stringify(last));
    }
  } catch {
    /* 运行详情不可用时仍然跳到工作台 */
  }
  goToConsole('console');
}

/* ============================== 发光连接线 ============================== */

function scheduleDrawLinks() {
  if (!S || S.disposed) return;
  if (S.resizeFrame) cancelAnimationFrame(S.resizeFrame);
  S.resizeFrame = requestAnimationFrame(() => {
    S.resizeFrame = null;
    drawLinks();
  });
}

function clearLinks() {
  const svg = q('#ov-links');
  if (svg) svg.innerHTML = '';
}

function drawLinks() {
  if (!S || S.disposed) return;
  const stage = q('#ov-org-stage');
  const svg = q('#ov-links');
  const ceo = q('#ov-ceo');
  if (!stage || !svg || !ceo) return;
  if (!svg.getClientRects().length) {
    // 移动端隐藏了 SVG，交给 CSS 的竖向结构中轴线
    svg.innerHTML = '';
    return;
  }

  const stageRect = stage.getBoundingClientRect();
  const ceoRect = ceo.getBoundingClientRect();
  if (!stageRect.width || !stageRect.height || !ceoRect.width) {
    svg.innerHTML = '';
    return;
  }

  const x1 = ceoRect.left - stageRect.left + ceoRect.width / 2;
  const y1 = ceoRect.bottom - stageRect.top - 4;
  const cards = [...qa('.ov-agent')].filter((card) => card.getBoundingClientRect().width > 0);
  const hubY = y1 + 20;

  const defs = `<defs>
    <linearGradient id="ov-link-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff8a4c" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#ffb36b" stop-opacity="0.22"/>
    </linearGradient>
    <filter id="ov-link-glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="2.6" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>`;

  let paths = `<path class="ov-link-glow" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${hubY.toFixed(1)}" stroke="#ff8a4c"/>`;
  paths += `<path class="ov-link ov-link-trunk" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${hubY.toFixed(1)}"/>`;
  let dots = `<circle class="ov-hub" cx="${x1.toFixed(1)}" cy="${hubY.toFixed(1)}" r="3.2"/>`;
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    const x2 = rect.left - stageRect.left + rect.width / 2;
    const y2 = rect.top - stageRect.top;
    const gap = Math.max(26, (y2 - hubY) * 0.62);
    const d = `M ${x1.toFixed(1)} ${hubY.toFixed(1)} C ${x1.toFixed(1)} ${(hubY + gap).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - gap).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    const accent = safeAccent(card.style.getPropertyValue('--a'), '#ff8a4c');
    paths += `<path class="ov-link-glow" d="${d}" stroke="${accent}"/>`;
    paths += `<path class="ov-link" d="${d}" style="--link:${accent}"/>`;
    dots += `<circle class="ov-link-dot" cx="${x2.toFixed(1)}" cy="${(y2 - 1).toFixed(1)}" r="2.4" fill="${accent}"/>`;
  }

  svg.setAttribute('viewBox', `0 0 ${stageRect.width.toFixed(1)} ${stageRect.height.toFixed(1)}`);
  svg.innerHTML = defs + paths + dots;
}

function observeResize() {
  if (!S || S.disposed) return;
  const stage = q('#ov-org-stage');
  if (!stage || typeof ResizeObserver === 'undefined') return;
  try {
    S.resizeObserver = new ResizeObserver(() => scheduleDrawLinks());
    S.resizeObserver.observe(stage);
  } catch {
    S.resizeObserver = null;
  }
}

/* ============================== 任务 ============================== */

function renderTasks() {
  const box = q('#ov-tasks-body');
  const sub = q('#ov-tasks-sub');
  if (!box) return;

  if (S?.cockpitLoading && !S.cockpit) return;

  if (!S?.cockpit) {
    box.innerHTML = errorBlock(S?.cockpitError || '任务数据暂不可用', { retry: 'cockpit', label: '任务加载失败' });
    if (sub) sub.textContent = '最近运行';
    return;
  }

  const tasks = Array.isArray(S.cockpit.tasks) ? S.cockpit.tasks.filter(Boolean) : [];
  const runningCount = tasks.filter((task) => ['running', 'awaiting_approval', 'queued'].includes(String(task.status))).length;
  if (sub) sub.textContent = runningCount ? `${runningCount} 个进行中 · 共 ${tasks.length} 条` : `最近 ${tasks.length} 条`;

  if (!tasks.length) {
    box.innerHTML = emptyBlock({
      iconName: 'layers',
      title: '暂无运行任务',
      desc: '去工作台输入一个目标，Agent 的运行记录会实时出现在这里。',
      actionHtml: `<button class="btn soft sm" type="button" data-ov-go="console">${icon('spark')} 去工作台派活</button>`,
    });
    return;
  }

  box.innerHTML = `<div class="ov-task-list">${tasks
    .slice(0, 8)
    .map((task) => {
      const status = taskStatusMeta(task.status);
      const runId = String(task.runId || task.id || '');
      const agentName = agentNameOf(task.agent);
      const priority = String(task.priority || '').toLowerCase();
      return `<button class="ov-task" type="button" data-ov-task="${escapeHtml(runId)}" data-ov-task-id="${escapeHtml(String(task.id || ''))}">
        <span class="ov-task-status"><span class="dot ${status.tone}${status.pulse ? ' pulse' : ''}"></span><span class="badge ${status.tone}">${escapeHtml(status.label)}</span></span>
        <span class="ov-task-main">
          <span class="ov-task-title" title="${escapeHtml(task.title || '未命名任务')}">${escapeHtml(task.title || '未命名任务')}</span>
          <span class="ov-task-meta">${escapeHtml(agentName)}${priority === 'high' ? '<span class="ov-prio">高优先</span>' : ''} · ${escapeHtml(fmt.timeAgo(task.updatedAt))}</span>
        </span>
        <span class="ov-task-arrow">${icon('chevron-right')}</span>
      </button>`;
    })
    .join('')}</div>`;
}

function agentNameOf(id) {
  const key = String(id || '');
  if (!key) return '团队';
  if (key === 'ceo') return S?.cockpit?.ceo?.name || 'CEO Agent';
  const agent = (S?.cockpit?.agents || []).find((item) => String(item?.id) === key);
  return agent?.name || key;
}

/* ============================== Agent 动态 ============================== */

function renderTimeline() {
  const box = q('#ov-timeline-body');
  const meta = q('#ov-timeline-meta');
  if (!box) return;
  if (S?.cockpitLoading && !S.cockpit) return;

  if (!S?.cockpit) {
    box.innerHTML = errorBlock(S?.cockpitError || '动态数据暂不可用', { retry: 'cockpit', label: '动态加载失败' });
    if (meta) meta.textContent = '';
    return;
  }

  const items = Array.isArray(S.cockpit.timeline) ? S.cockpit.timeline.filter(Boolean) : [];
  if (meta) meta.textContent = items.length ? `${items.length} 条动态` : '';

  if (!items.length) {
    box.innerHTML = emptyBlock({
      iconName: 'activity',
      title: '暂无 Agent 动态',
      desc: '团队运行、工具调用与审批事件产生后，这里会按时间线记录。',
    });
    return;
  }

  box.innerHTML = `<div class="ov-timeline-list">${items
    .slice(0, 12)
    .map((item) => {
      const tone = ['ok', 'info', 'warn', 'err'].includes(String(item.tone)) ? String(item.tone) : 'info';
      const typeLabel = TYPE_LABELS[String(item.type)] || '动态';
      const text = String(item.text || '').trim();
      return `<div class="ov-tl-item ov-tl-${tone}">
        <span class="ov-tl-dot ${tone}"></span>
        <div class="ov-tl-main">
          <div class="ov-tl-head">
            <span class="ov-tl-type">${escapeHtml(typeLabel)}</span>
            <span class="ov-tl-time" title="${escapeHtml(fmt.dateTime(item.ts))}">${escapeHtml(fmt.timeAgo(item.ts))}</span>
          </div>
          <div class="ov-tl-text">${text ? md(text) : '<span class="muted">（空事件）</span>'}</div>
        </div>
      </div>`;
    })
    .join('')}</div>`;
}

/* ============================== 本机电脑 ============================== */

function renderLocal() {
  const box = q('#ov-local-body');
  const badge = q('#ov-local-badge');
  if (!box) return;

  const snapshot = localSnapshot();
  if (!snapshot) {
    if (S?.localLoading) return;
    if (S?.localError) {
      box.innerHTML = errorBlock(S.localError, { retry: 'local', label: '本机信息加载失败' });
    } else {
      box.innerHTML = emptyBlock({
        iconName: 'cpu',
        title: '暂无本机信息',
        desc: '本机信息接口未返回数据，请确认后端 /api/machine/local 可用。',
      });
    }
    if (badge) badge.textContent = '';
    return;
  }

  const data = snapshot.data || {};
  const cpu = data.cpu || {};
  const memory = data.memory || {};
  const disks = Array.isArray(data.disks) ? data.disks : [];
  const adb = data.adb || {};
  const loadPct = clampPercent(cpu.loadPct);
  const memPct = clampPercent(memory.usedPct);
  const memTotalGB = bytesToGB(memory.totalBytes);
  const memFreeGB = bytesToGB(memory.freeBytes);
  const memUsedGB = memTotalGB !== null && memFreeGB !== null ? memTotalGB - memFreeGB : null;

  if (badge) badge.textContent = snapshot.source === 'local' ? '实时' : '聚合';

  const meters = [];
  meters.push(
    meterHtml({
      label: 'CPU 负载',
      pct: loadPct,
      color: '#ff8a4c',
      detail: cpu.model ? escapeHtml(fmt.truncate(String(cpu.model), 30)) : '',
    })
  );
  meters.push(
    meterHtml({
      label: '内存占用',
      pct: memPct,
      color: '#5ad1c8',
      detail:
        memTotalGB !== null
          ? `${escapeHtml(gbText(memUsedGB))} / ${escapeHtml(gbText(memTotalGB))}`
          : memory.totalBytes
            ? `${fmt.bytes(memory.totalBytes)}`
            : '',
    })
  );
  disks.slice(0, 2).forEach((disk) => {
    const size = Number(disk.sizeGB);
    const free = Number(disk.freeGB);
    const usedPct = size > 0 && Number.isFinite(free) ? ((size - free) / size) * 100 : null;
    meters.push(
      meterHtml({
        label: `磁盘 ${disk.drive || ''}`.trim(),
        pct: clampPercent(usedPct),
        color: '#ffb36b',
        detail: size > 0 ? `剩余 ${escapeHtml(gbText(free))} / 共 ${escapeHtml(gbText(size))}` : '',
      })
    );
  });

  const kv = [];
  if (data.hostname) kv.push(kvRow('主机名', escapeHtml(data.hostname)));
  if (data.platform) kv.push(kvRow('系统', escapeHtml(`${data.platform}${data.arch ? ' · ' + data.arch : ''}`)));
  if (data.node) kv.push(kvRow('Node', `<span class="mono">${escapeHtml(data.node)}</span>`));
  if (data.workspaceDir) kv.push(kvRow('工作目录', `<code class="ov-path mono" title="${escapeHtml(data.workspaceDir)}">${escapeHtml(data.workspaceDir)}</code>`));
  if (data.uptimeSec) kv.push(kvRow('运行时长', escapeHtml(fmt.duration(data.uptimeSec))));
  kv.push(
    kvRow(
      'ADB',
      adb.available
        ? `<span class="badge ok"><span class="dot ok"></span>可用${adb.version ? ' · v' + escapeHtml(adb.version) : ''}</span>`
        : `<span class="badge neutral">未检测到</span>`
    )
  );

  box.innerHTML = `
    <div class="ov-meters">${meters.join('')}</div>
    <div class="ov-kv">${kv.join('')}</div>
    <div class="ov-local-foot">
      ${snapshot.source === 'local' ? '' : `<span class="ov-note">${icon('info')} 来自运转台聚合（/api/cockpit.system）</span>`}
      <button class="ov-link-btn" type="button" data-ov-go="devices">手机控制 ${icon('arrow-right')}</button>
    </div>`;
}

function meterHtml({ label, pct, color, detail }) {
  const valid = pct !== null;
  const value = valid ? Math.max(2, pct) : 0;
  const tone = valid && pct >= 85 ? 'is-hot' : valid && pct >= 65 ? 'is-warm' : '';
  return `<div class="ov-meter ${tone}">
    <div class="ov-meter-head"><span>${escapeHtml(label)}</span><b>${valid ? Math.round(pct) + '%' : '—'}</b></div>
    <div class="ov-bar"><span class="ov-bar-fill" style="width:${value.toFixed(1)}%;background:${escapeHtml(color)}"></span></div>
    ${detail ? `<div class="ov-meter-foot">${detail}</div>` : ''}
  </div>`;
}

function kvRow(label, valueHtml) {
  return `<div class="ov-kv-row"><span class="ov-kv-key">${escapeHtml(label)}</span><span class="ov-kv-val">${valueHtml}</span></div>`;
}

/* ============================== 云电脑 / 远程主机 ============================== */

function renderHosts() {
  const box = q('#ov-hosts-body');
  if (!box) return;

  if (S?.hostsLoading && !S.hosts) return;

  if (!S?.hosts && S?.hostsError) {
    box.innerHTML = errorBlock(S.hostsError, { retry: 'hosts', label: '远程主机加载失败' });
    return;
  }

  const hosts = Array.isArray(S?.hosts) ? S.hosts : [];
  if (!hosts.length) {
    box.innerHTML = emptyBlock({
      iconName: 'globe',
      title: '还没有云电脑 / 远程主机',
      desc: '添加任意可 SSH 登录的云主机，即可让 Agent 在远程算力上执行任务（ssh_exec 会请求审批）。',
      actionHtml: `<button class="btn soft sm" type="button" data-ov-host-add-inline>${icon('plus')} 添加云主机</button>`,
    });
    box.querySelector('[data-ov-host-add-inline]')?.addEventListener('click', openAddHostModal);
    return;
  }

  box.innerHTML = `<div class="ov-host-list">${hosts
    .map((host) => {
      const id = String(host.id || host._id || host.name || '');
      const test = S?.hostTests?.[id];
      const state = test?.loading ? 'info' : test?.ok ? 'ok' : test?.ok === false ? 'err' : 'neutral';
      const stateLabel = test?.loading ? '测试中…' : test?.ok ? '连接正常' : test?.ok === false ? '连接失败' : '未测试';
      const meta = [`${host.user || 'root'}@${host.host || ''}`, host.port ? ':' + host.port : ''].join('');
      const latency = test?.result?.latencyMs ?? host.lastLatencyMs;
      return `<div class="ov-host" data-ov-host-id="${escapeHtml(id)}">
        <span class="ov-host-ic">${icon('globe')}</span>
        <div class="ov-host-main">
          <div class="ov-host-name">${escapeHtml(host.name || host.host || '远程主机')}
            <span class="badge ${state}"><span class="dot ${state === 'neutral' ? '' : state}"></span>${escapeHtml(stateLabel)}</span>
          </div>
          <div class="ov-host-meta mono" title="${escapeHtml(meta)}">${escapeHtml(meta)}${Number.isFinite(Number(latency)) ? ` · ${fmt.ms(latency)}` : ''}</div>
        </div>
        <div class="ov-host-actions">
          <button class="btn ghost sm" type="button" data-ov-host-test="${escapeHtml(id)}">测试连接</button>
          <button class="icon-btn" type="button" data-ov-host-del="${escapeHtml(id)}" title="删除主机">${icon('trash')}</button>
        </div>
      </div>`;
    })
    .join('')}</div>
    <div class="ov-hosts-foot">
      <button class="ov-link-btn" type="button" data-ov-host-guide>配置说明 ${icon('external')}</button>
      <span class="ov-note">${icon('shield')} 远程命令执行需审批</span>
    </div>`;

  box.querySelector('[data-ov-host-guide]')?.addEventListener('click', openHostGuide);
}

async function testHost(id) {
  if (!S || S.disposed || !id) return;
  S.hostTests[id] = { loading: true, ok: null };
  renderHosts();
  try {
    const result = await api.post(`/api/machine/hosts/${encodeURIComponent(id)}/test`, {});
    if (!S || S.disposed) return;
    S.hostTests[id] = { loading: false, ok: Boolean(result?.ok), result };
    toast(result?.ok ? `连接成功（${fmt.ms(result?.latencyMs)}）` : `连接失败：${result?.detail || '无法通过 SSH 连接'}`, result?.ok ? 'ok' : 'err', { timeout: 4200 });
  } catch (err) {
    if (!S || S.disposed) return;
    S.hostTests[id] = { loading: false, ok: false, result: { detail: humanizeError(err) } };
    toast(`测试失败：${humanizeError(err)}`, 'err', { timeout: 4600 });
  }
  renderHosts();
}

async function removeHost(id) {
  if (!S || S.disposed || !id) return;
  const host = (S.hosts || []).find((item) => String(item.id || item._id) === String(id));
  const ok = await confirmDialog({
    title: '删除远程主机',
    message: `确定删除「${host?.name || id}」吗？删除后 Agent 将无法再使用该云电脑。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok || !S || S.disposed) return;
  try {
    await api.del(`/api/machine/hosts/${encodeURIComponent(id)}`);
    if (!S || S.disposed) return;
    toast('已删除远程主机', 'ok');
    await loadHosts();
  } catch (err) {
    toast(`删除失败：${humanizeError(err)}`, 'err');
  }
}

function openAddHostModal() {
  if (!S || S.disposed) return;
  const form = el('div', { class: 'ov-form' });
  form.innerHTML = `
    <div class="field">
      <label class="label">名称</label>
      <input class="input" data-field="name" placeholder="例如：阿里云 A100 训练机" autocomplete="off" />
    </div>
    <div class="field">
      <label class="label">主机地址 <span class="req">*</span></label>
      <input class="input" data-field="host" placeholder="IP 或域名，例如 203.0.113.10" autocomplete="off" spellcheck="false" />
    </div>
    <div class="ov-form-row">
      <div class="field">
        <label class="label">端口</label>
        <input class="input" data-field="port" value="22" inputmode="numeric" autocomplete="off" />
      </div>
      <div class="field">
        <label class="label">用户</label>
        <input class="input" data-field="user" placeholder="root" autocomplete="off" spellcheck="false" />
      </div>
    </div>
    <div class="field">
      <label class="label">私钥路径（可选）</label>
      <input class="input" data-field="keyPath" placeholder="%USERPROFILE%\\.ssh\\id_ed25519" autocomplete="off" spellcheck="false" />
    </div>
    <div class="hint">只保存主机与私钥路径，不保存密码；首次连接前请确认本机 ssh 已可免密登录该主机。远程命令执行会经过审批并写入审计。</div>`;

  const handle = modal({
    title: '添加云电脑 / 远程主机',
    width: 560,
    body: form,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '添加',
        cls: 'primary',
        onClick: async () => {
          const read = (key) => String(form.querySelector(`[data-field="${key}"]`)?.value || '').trim();
          const name = read('name');
          const host = read('host');
          const user = read('user') || 'root';
          const port = Number(read('port') || 22);
          const keyPath = read('keyPath');
          if (!host) {
            toast('请填写主机地址', 'warn');
            return false;
          }
          try {
            await api.post('/api/machine/hosts', { name: name || host, host, user, port, ...(keyPath ? { keyPath } : {}) });
            toast('已添加远程主机，可点击「测试连接」验证', 'ok');
            await loadHosts();
            return true;
          } catch (err) {
            toast(`添加失败：${humanizeError(err)}`, 'err');
            return false;
          }
        },
      },
    ],
  });
  handle;
}

function openHostGuide() {
  modal({
    title: '云电脑 / 远程主机配置说明',
    width: 600,
    body: `<div class="ov-guide">
      <p>云电脑 = 任意可 SSH 登录的云主机。本产品通过 Windows 自带的 <code>ssh.exe</code> 连接，不保存密码，只保存私钥路径。</p>
      <div class="ov-guide-block">
        <div class="ov-guide-title">1. 在本机准备免密登录</div>
        <ol>
          <li>生成密钥（若已有可跳过）：<code>ssh-keygen -t ed25519</code></li>
          <li>把公钥写入远程主机：<code>type %USERPROFILE%\\.ssh\\id_ed25519.pub | ssh user@host "cat >> ~/.ssh/authorized_keys"</code></li>
          <li>验证：<code>ssh -o BatchMode=yes user@host echo ok</code></li>
        </ol>
      </div>
      <div class="ov-guide-block">
        <div class="ov-guide-title">2. 在运转台添加主机</div>
        <p>点击「云电脑 / 远程主机」右上角「添加」，填写名称、IP、端口、用户与私钥路径即可；随后点击「测试连接」查看延迟。</p>
      </div>
      <div class="ov-guide-block">
        <div class="ov-guide-title">3. 安全边界</div>
        <p>AI 调用 <code>ssh_exec</code> 属于高风险工具，必须人工审批；执行命令与结果会写入审计链。建议只添加受信任的主机，并使用最小权限账号。</p>
      </div>
      <div class="hint">详细文档见仓库 docs/ 目录；相关接口：GET/POST /api/machine/hosts、POST /api/machine/hosts/:id/test。${escapeHtml('')}</div>
    </div>`,
    actions: [{ label: '知道了', cls: 'primary' }],
  });
}

/* ============================== 联网搜索 ============================== */

function onSearchSubmit(event) {
  event.preventDefault();
  runSearch();
}

async function runSearch() {
  if (!S || S.disposed) return;
  const input = q('#ov-search-input');
  const query = String(input?.value || '').trim();
  if (!query) {
    toast('请输入要搜索的关键词', 'warn');
    input?.focus();
    return;
  }
  S.search = { query, loading: true, error: null, data: null };
  renderSearch();
  const button = q('#ov-search-btn');
  if (button) button.disabled = true;
  try {
    const data = await api.get(`/api/search?q=${encodeURIComponent(query)}&limit=6`);
    if (!S || S.disposed) return;
    S.search = { query, loading: false, error: null, data: data || null };
    if (data && data.ok === false) {
      S.search.error = humanizeError(data.error || '联网搜索失败', '搜索失败');
    }
  } catch (err) {
    if (!S || S.disposed) return;
    S.search = { query, loading: false, error: humanizeError(err, '搜索失败'), data: null };
  } finally {
    if (!S || S.disposed) return;
    const btn = q('#ov-search-btn');
    if (btn) btn.disabled = false;
    renderSearch();
  }
}

function renderSearch() {
  const box = q('#ov-search-body');
  const meta = q('#ov-search-meta');
  const state = S?.search || { loading: false, error: null, data: null };
  if (!box) return;

  if (meta) {
    const rawProvider = String(state.data?.provider || '').toLowerCase();
    const providerLabel = { bing: 'Bing', so: '360', baidu: '百度' }[rawProvider] || (state.data ? '多引擎' : '多引擎');
    meta.textContent = state.data?.tookMs ? `${providerLabel} · ${fmt.ms(state.data.tookMs)}` : providerLabel;
  }

  if (state.loading) {
    box.innerHTML = `<div class="ov-search-loading">${ui.spinner()}<span>正在联网检索「${escapeHtml(state.query)}」…</span></div>${skeletonLines(['80%', '62%', '74%'])}`;
    return;
  }

  if (state.error) {
    box.innerHTML = errorBlock(state.error, { retry: 'search', label: '搜索失败' });
    return;
  }

  if (!state.data) {
    box.innerHTML = `<div class="ov-search-idle">
      <div class="ov-hint">输入关键词后由后端多引擎真实联网检索（360 / 百度 / Bing 自动回退），结果可一键交给 AI 深入研究。</div>
      <div class="ov-chips">
        <button class="chip" type="button" data-ov-search-chip="AI Agent 2026 趋势">AI Agent 趋势</button>
        <button class="chip" type="button" data-ov-search-chip="DeepSeek 最新模型">DeepSeek 最新模型</button>
        <button class="chip" type="button" data-ov-search-chip="企业微信 群机器人 webhook">企业微信 webhook</button>
      </div>
    </div>`;
    return;
  }

  const results = Array.isArray(state.data.results) ? state.data.results.filter(Boolean) : [];
  if (!results.length) {
    box.innerHTML = emptyBlock({
      iconName: 'search',
      title: '没有找到相关结果',
      desc: `「${state.query}」未返回结果，换个关键词试试。`,
    });
    return;
  }

  box.innerHTML = `
    <div class="ov-search-count">找到 ${results.length} 条结果${state.data.query && state.data.query !== state.query ? `（规范化：${escapeHtml(state.data.query)}）` : ''}</div>
    <div class="ov-results">${results.map(searchResultHtml).join('')}</div>
    <div class="ov-search-actions">
      <button class="btn soft sm" type="button" data-ov-digest>${icon('spark')} 把结果摘要发给 AI</button>
    </div>`;
}

function searchResultHtml(result) {
  const url = String(result.url || '');
  let domain = '';
  try {
    domain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    domain = url ? url.replace(/^https?:\/\//, '').split('/')[0] : '未知来源';
  }
  const title = String(result.title || url || '未命名结果');
  const snippet = String(result.snippet || result.description || '').trim();
  return `<article class="ov-result">
    <div class="ov-result-head">
      <a class="ov-result-title" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>
      <span class="ov-result-domain">${escapeHtml(domain)}</span>
    </div>
    ${snippet ? `<div class="ov-result-snippet">${escapeHtml(fmt.truncate(snippet, 150))}</div>` : ''}
    <div class="ov-result-actions">
      <button class="ov-link-btn" type="button" data-ov-research="${escapeHtml(url)}" data-ov-research-title="${escapeHtml(title)}">${icon('spark')} 交给 AI 研究</button>
    </div>
  </article>`;
}

function sendSearchDigest() {
  if (!S || S.disposed) return;
  const data = S.search?.data;
  const results = Array.isArray(data?.results) ? data.results.slice(0, 5) : [];
  if (!results.length) {
    toast('还没有可发送的搜索结果', 'warn');
    return;
  }
  const lines = results.map((item, index) => `${index + 1}. ${item.title || item.url}${item.url ? `（${item.url}）` : ''}`);
  const goal = `请基于以下联网搜索结果，输出一份结构化摘要与要点分析，并标注引用来源：\n搜索词：${S.search.query}\n${lines.join('\n')}`;
  prefillConsole(goal, '已把搜索结果交给 AI（工作台已预填目标）');
}

/* ============================== 消息集成 ============================== */

function integrationSettings(data) {
  if (!data || typeof data !== 'object') return {};
  return data.settings && typeof data.settings === 'object' ? data.settings : data;
}

function integrationConfigured(data, kind) {
  if (!data) return false;
  const direct = data[kind];
  if (direct && typeof direct === 'object') {
    return Boolean(direct.configured ?? direct.ok ?? direct.enabled ?? direct.webhookMasked);
  }
  if (typeof direct === 'boolean') return direct;
  const channels = data.channels?.[kind];
  if (channels && typeof channels === 'object') return Boolean(channels.configured ?? channels.ok);
  const settings = integrationSettings(data);
  const key = kind === 'feishu' ? 'feishuWebhook' : kind === 'wecom' ? 'wecomWebhook' : 'genericWebhook';
  const raw = settings?.[key] ?? data?.[key] ?? data?.webhooks?.[kind];
  return Boolean(raw);
}

function integrationTone(data, kind) {
  return integrationConfigured(data, kind) ? 'ok' : 'neutral';
}

function renderIntegrations() {
  const box = q('#ov-integrations-body');
  if (!box) return;

  if (S?.integrationsLoading && !S.integrations) return;

  if (!S?.integrations) {
    box.innerHTML = errorBlock(S?.integrationsError || '消息集成接口暂不可用', {
      retry: 'integrations',
      label: '消息集成加载失败',
    });
    return;
  }

  const data = S.integrations;
  const channels = [
    { kind: 'feishu', label: '飞书', desc: '自定义机器人 webhook' },
    { kind: 'wecom', label: '企业微信', desc: '群机器人（微信侧通知）' },
    { kind: 'pushplus', label: 'PushPlus', desc: '个人微信推送（Token，微信群主不可用时推荐）' },
    { kind: 'serverchan', label: 'Server酱', desc: '个人微信推送（SendKey）' },
    { kind: 'generic', label: '通用 webhook', desc: '自定义 HTTP 回调' },
  ];
  const configured = channels.filter((channel) => integrationConfigured(data, channel.kind)).length;

  box.innerHTML = `
    <div class="ov-int-head">
      <span class="ov-int-summary">${configured} / ${channels.length} 渠道已配置</span>
      <span class="row gap-sm">
        <button class="btn ghost sm" type="button" data-ov-int-config>${icon('settings')} 配置 webhook</button>
        <button class="btn ghost sm" type="button" data-ov-int-all>${icon('send')} 全渠道测试</button>
      </span>
    </div>
    <div class="ov-int-list">
      ${channels
        .map((channel) => {
          const configuredChannel = integrationConfigured(data, channel.kind);
          const test = S.intTests[channel.kind];
          const state = test?.loading ? 'info' : configuredChannel ? 'ok' : 'neutral';
          return `<div class="ov-int-row">
            <span class="dot ${state === 'neutral' ? '' : state}${test?.loading ? ' pulse' : ''}"></span>
            <div class="ov-int-main">
              <div class="ov-int-name">${escapeHtml(channel.label)}<span class="badge ${configuredChannel ? 'ok' : 'neutral'}">${configuredChannel ? '已配置' : '未配置'}</span></div>
              <div class="ov-int-desc">${escapeHtml(channel.desc)}${test?.result?.latencyMs ? ` · ${fmt.ms(test.result.latencyMs)}` : ''}</div>
            </div>
            <button class="btn ghost sm" type="button" data-ov-int-test="${channel.kind}">测试</button>
          </div>`;
        })
        .join('')}
    </div>
    <div class="ov-int-foot">
      <button class="ov-link-btn" type="button" data-ov-int-guide>配置步骤 ${icon('arrow-right')}</button>
      <span class="ov-note">${icon('info')} 运行完成 / 审批 / 异常会推送</span>
    </div>`;
}

async function testIntegration(kind) {
  if (!S || S.disposed || !kind) return;
  const label = kind === 'feishu' ? '飞书' : kind === 'wecom' ? '企业微信' : '通用 webhook';
  S.intTests[kind] = { loading: true, ok: null, result: null };
  renderIntegrations();
  try {
    const result = await api.post('/api/integrations/test', { kind });
    if (!S || S.disposed) return;
    S.intTests[kind] = { loading: false, ok: Boolean(result?.ok), result };
    toast(result?.ok ? `${label} 测试成功（${fmt.ms(result?.latencyMs)}）` : `${label} 测试失败：${result?.error || '未配置或不可达'}`, result?.ok ? 'ok' : 'err', { timeout: 4200 });
  } catch (err) {
    if (!S || S.disposed) return;
    S.intTests[kind] = { loading: false, ok: false, result: { error: humanizeError(err) } };
    toast(`${label} 测试失败：${humanizeError(err)}`, 'err', { timeout: 4600 });
  }
  renderIntegrations();
}

async function testAllNotifications() {
  if (!S || S.disposed) return;
  try {
    const result = await api.post('/api/notify/test', {
      title: 'AI Native Studio 通知测试',
      text: '这是一条来自公司运转台的通知测试消息。',
    });
    if (!S || S.disposed) return;
    const sent = Array.isArray(result?.sent) ? result.sent.length : 0;
    const errors = Array.isArray(result?.errors) ? result.errors.length : 0;
    toast(`全渠道测试：成功 ${sent} 个${errors ? `，失败 ${errors} 个` : ''}`, sent ? 'ok' : 'warn', { timeout: 4600 });
  } catch (err) {
    toast(`全渠道测试失败：${humanizeError(err)}`, 'err', { timeout: 4600 });
  }
}

/** Webhook 配置弹层：飞书 / 企业微信 / 通用，明文只写本地、不回传 */
function openIntegrationConfig() {
  const data = S?.integrations || {};
  const masked = {
    feishu: data.feishuWebhook || '',
    wecom: data.wecomWebhook || '',
    generic: data.genericWebhook || '',
    pushplus: data.pushplusToken || '',
    serverchan: data.serverchanKey || '',
  };
  const enabled = data.enabled !== false;
  const form = `
    <div class="ov-int-form" id="ov-int-webhook-form">
      <p class="hint">企业微信群机器人：企业微信群 → 群设置 → 群机器人 → 添加机器人 → 复制 Webhook 地址（形如 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…）。若群是家校群/外部群，请改用下方「个人微信推送」。</p>
      <div class="field">
        <label class="label" for="ov-int-feishu">飞书 webhook</label>
        <input class="input mono" id="ov-int-feishu" type="url" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(masked.feishu || 'https://open.feishu.cn/open-apis/bot/v2/hook/…')}" />
      </div>
      <div class="field">
        <label class="label" for="ov-int-wecom">企业微信 webhook（微信侧）</label>
        <input class="input mono" id="ov-int-wecom" type="url" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(masked.wecom || 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…')}" />
      </div>
      <div class="field">
        <label class="label" for="ov-int-pushplus">PushPlus Token（个人微信，推荐）</label>
        <input class="input mono" id="ov-int-pushplus" type="text" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(masked.pushplus || '登录 pushplus.plus → 一对一推送 → 复制 token')}" />
      </div>
      <div class="field">
        <label class="label" for="ov-int-serverchan">Server酱 SendKey（个人微信）</label>
        <input class="input mono" id="ov-int-serverchan" type="text" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(masked.serverchan || '登录 sct.ftqq.com → 复制 SendKey')}" />
      </div>
      <div class="field">
        <label class="label" for="ov-int-generic">通用 webhook</label>
        <input class="input mono" id="ov-int-generic" type="url" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(masked.generic || 'https://example.com/webhook')}" />
      </div>
      <label class="switch" style="margin-top:4px">
        <input type="checkbox" id="ov-int-enabled" ${enabled ? 'checked' : ''} />
        <span class="track"></span>
        <span>启用通知：运行完成 / 需要审批 / 运行异常时自动推送</span>
      </label>
      <div class="hint mt-8">输入框留空表示保持原值不变；输入单个「-」表示清空该渠道。Webhook 明文只保存在本机 data/collections/integrations.json，接口只回传尾部 6 位脱敏值。</div>
    </div>`;
  const handle = modal({
    title: '配置消息 webhook',
    width: 620,
    body: form,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '保存配置',
        cls: 'primary',
        onClick: async () => {
          const read = (id) => String(document.getElementById(id)?.value ?? '').trim();
          const patch = {};
          for (const [kind, field] of [['feishu', 'feishuWebhook'], ['wecom', 'wecomWebhook'], ['pushplus', 'pushplusToken'], ['serverchan', 'serverchanKey'], ['generic', 'genericWebhook']]) {
            const value = read(`ov-int-${kind}`);
            if (value === '-') patch[field] = '';
            else if (value) patch[field] = value;
          }
          patch.enabled = Boolean(document.getElementById('ov-int-enabled')?.checked);
          try {
            await api.patch('/api/integrations', patch);
            toast('消息集成配置已保存（本机）', 'ok', { timeout: 2600 });
            await loadIntegrations();
          } catch (err) {
            toast(`保存失败：${humanizeError(err)}`, 'err', { timeout: 4600 });
            return false;
          }
          return true;
        },
      },
    ],
  });
  handle;
}

function openIntegrationGuide() {
  modal({
    title: '飞书 / 企业微信通知配置',
    width: 620,
    body: `<div class="ov-guide">
      <p>消息集成使用各平台的「群机器人 webhook」：AI 运行完成、需要审批或出现异常时，自动把摘要推送到群里。未配置时不会推送，也不影响其它功能。</p>
      <div class="ov-guide-block">
        <div class="ov-guide-title">飞书 · 自定义机器人</div>
        <ol>
          <li>在飞书群聊设置 →「群机器人」→ 添加「自定义机器人」。</li>
          <li>复制 webhook 地址（形如 https://open.feishu.cn/open-apis/bot/v2/hook/…）。</li>
          <li>在本页点「配置 webhook」填入飞书 webhook 并保存，然后点「测试」。</li>
        </ol>
      </div>
      <div class="ov-guide-block">
        <div class="ov-guide-title">企业微信 · 群机器人（微信侧）</div>
        <ol>
          <li>在企业微信群 → 群设置 →「群机器人」→ 添加机器人。</li>
          <li>复制 webhook 地址（形如 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…）。</li>
          <li>在本页点「配置 webhook」填入企业微信 webhook 并保存，然后点「测试」。</li>
        </ol>
        <p class="hint">微信个人号没有官方 API，因此微信侧通知通过「企业微信群机器人」实现。</p>
      </div>
      <div class="ov-guide-block">
        <div class="ov-guide-title">个人微信 · PushPlus / Server酱（推荐，不受群类型限制）</div>
        <ol>
          <li>PushPlus：微信扫码登录 https://www.pushplus.plus → 复制 token → 粘贴到「PushPlus Token」。</li>
          <li>Server酱：微信扫码登录 https://sct.ftqq.com → 复制 SendKey → 粘贴到「Server酱 SendKey」。</li>
          <li>保存后点「测试」，你的个人微信会收到一条测试消息。</li>
        </ol>
        <p class="hint">适合家校群/外部群等无法添加企业微信机器人的场景；同样只保存在本机、接口只回传尾部脱敏值。</p>
      </div>
      <div class="ov-guide-block">
        <div class="ov-guide-title">通用 webhook</div>
        <p>任何接收 JSON <code>{ title, text, kind, at }</code> 的 HTTP 地址都可以作为通用 webhook，用于接入自建通知服务。</p>
      </div>
      <div class="hint">完整步骤见仓库 docs/integrations.md；所有 webhook 都会脱敏保存，接口不会回传明文。</div>
    </div>`,
    actions: [
      { label: '关闭', cls: 'ghost' },
      {
        label: '打开配置',
        cls: 'primary',
        onClick: () => {
          setTimeout(() => openIntegrationConfig(), 60);
        },
      },
    ],
  });
}
