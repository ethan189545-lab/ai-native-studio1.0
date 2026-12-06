/**
 * app.js — 应用外壳：导航、hash 路由、页面懒加载、全局状态刷新。
 */
import {
  state,
  setState,
  api,
  navigate,
  icon,
  ui,
  el,
  escapeHtml,
  toast,
  hydrateIcons,
} from './core.js';

export const PAGES = {
  overview: { label: '运转台', icon: 'network', title: '公司运转台', module: '/js/overview.js' },
  console: { label: '工作台', icon: 'spark', title: '工作台', module: '/js/console.js' },
  knowledge: { label: '知识库', icon: 'book', title: '知识库', module: '/js/knowledge.js' },
  memory: { label: '记忆', icon: 'brain', title: '记忆', module: '/js/memory.js' },
  models: { label: '模型路由', icon: 'cpu', title: '模型与路由', module: '/js/models.js' },
  agents: { label: 'AI 团队', icon: 'users', title: 'AI 团队 · AI 控制 AI', module: '/js/agents.js' },
  devices: { label: '手机控制', icon: 'smartphone', title: '手机控制台', module: '/js/devices.js' },
  observability: { label: '可观测', icon: 'activity', title: '可观测性', module: '/js/observability.js' },
  evals: { label: '评测进化', icon: 'flask', title: '评测与进化', module: '/js/evals.js' },
  capabilities: { label: '能力矩阵', icon: 'layers', title: 'AI Native 能力矩阵', module: '/js/capabilities.js' },
  settings: { label: '设置', icon: 'settings', title: '设置', module: '/js/settings.js' },
};

let cleanup = null;
let currentPage = null;
let refreshTimer = null;

/* ================= 导航 ================= */
function renderRail(active) {
  const nav = document.getElementById('rail-nav');
  if (!nav) return;
  nav.innerHTML = Object.entries(PAGES)
    .filter(([key]) => key !== 'settings')
    .map(
      ([key, page]) => `
      <a class="rail-item ${key === active ? 'active' : ''}" href="#/${key}" data-page="${key}" title="${escapeHtml(page.title)}">
        <span class="rail-ic">${icon(page.icon)}</span>
        <span class="rail-label">${escapeHtml(page.label)}</span>
      </a>`
    )
    .join('');
  document.querySelectorAll('.rail-foot .rail-item').forEach((node) => {
    node.classList.toggle('active', active === 'settings');
    node.onclick = () => navigate('settings');
  });
}

function updateTopbar(page) {
  const def = PAGES[page] || PAGES.console;
  const titleNode = document.getElementById('topbar-title');
  if (titleNode) titleNode.textContent = def.title;
  document.title = `${def.label} · AI Native Studio`;
}

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, queryString] = raw.split('?');
  const page = PAGES[name] ? name : 'overview';
  return { page, query: new URLSearchParams(queryString || '') };
}

/* ================= 顶栏状态 ================= */
function renderProviderHealth() {
  const wrap = document.getElementById('provider-health');
  if (!wrap) return;
  const providers = state.models?.providers || state.health?.providers || [];
  if (!providers.length) {
    wrap.innerHTML = `<span class="ph-item"><span class="dot warn"></span><span class="ph-name">模型状态未知</span></span>`;
    return;
  }
  wrap.innerHTML = providers
    .map((p) => {
      const health = p.health?.status || (p.hasKey === false ? 'error' : 'unknown');
      const tone = p.restricted ? 'warn' : health === 'ok' ? 'ok' : health === 'error' ? 'err' : health === 'unknown' ? 'info' : 'warn';
      const tip = `${p.name}${p.restricted ? '（受限）' : ''}：${health}${p.health?.latencyMs ? ` · ${p.health.latencyMs}ms` : ''}${p.health?.error ? ' · ' + p.health.error : ''}`;
      return `<span class="ph-item" title="${escapeHtml(tip)}"><span class="dot ${tone} ${health === 'unknown' ? 'pulse' : ''}"></span><span class="ph-name">${escapeHtml(p.name)}</span></span>`;
    })
    .join('');
}

function renderProfileSelect() {
  const select = document.getElementById('profile-select');
  if (!select) return;
  const profiles = state.models?.profiles || [
    { id: 'quality', label: '质量优先' },
    { id: 'balanced', label: '均衡' },
    { id: 'speed', label: '速度优先' },
    { id: 'cost', label: '成本优先' },
  ];
  const current = state.profile || state.settings?.routingProfile || 'balanced';
  select.innerHTML = profiles
    .map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === current ? 'selected' : ''}>${escapeHtml(p.label)}</option>`)
    .join('');
}

async function refreshShell() {
  try {
    const [health, system] = await Promise.all([api.get('/api/health'), api.get('/api/system')]);
    setState({ health, system, bootError: null });
  } catch (err) {
    setState({ bootError: err.message });
  }
  try {
    const settings = await api.get('/api/settings');
    setState({ settings, profile: settings?.routingProfile || state.profile });
  } catch {
    /* 平台层未就绪时忽略 */
  }
  try {
    const models = await api.get('/api/models');
    setState({ models });
  } catch {
    /* 平台层未就绪时忽略 */
  }
  renderProviderHealth();
  renderProfileSelect();
}

/* ================= 页面挂载 ================= */
async function mount(page) {
  const root = document.getElementById('page-root');
  if (!root) return;
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.warn('[app] 页面清理失败', err);
    }
    cleanup = null;
  }
  currentPage = page;
  root.scrollTop = 0;
  root.innerHTML = `<div class="page"><div class="row gap-sm" style="color:var(--text-3)">${ui.spinner()}<span>正在加载${escapeHtml(PAGES[page].label)}…</span></div></div>`;
  try {
    const mod = await import(PAGES[page].module);
    if (typeof mod.mount !== 'function') throw new Error('页面模块缺少 mount 导出');
    const { query } = parseRoute();
    const ctx = {
      navigate,
      refreshShell,
      state,
      query,
      icon,
      ui,
      api,
      toast,
    };
    cleanup = (await mod.mount(root, ctx)) || null;
  } catch (err) {
    console.error(`[app] 页面 ${page} 加载失败`, err);
    root.innerHTML = `<div class="page"><div class="empty">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">页面加载失败</div>
      <div class="empty-desc">${escapeHtml(err.message || String(err))}</div>
      <div class="empty-actions">
        <button class="btn soft" type="button" onclick="location.reload()">重新加载</button>
        <button class="btn ghost" type="button" id="go-console">返回工作台</button>
      </div>
    </div></div>`;
    root.querySelector('#go-console')?.addEventListener('click', () => navigate('console'));
  }
}

async function route() {
  const { page } = parseRoute();
  // 页面切换时清理未关闭的弹层，避免遮罩残留
  const overlay = document.getElementById('overlay-root');
  if (overlay) overlay.innerHTML = '';
  document.body.style.overflow = '';
  setState({ page });
  renderRail(page);
  updateTopbar(page);
  await mount(page);
}

/* ================= 启动 ================= */
function bindGlobalUI() {
  document.getElementById('btn-refresh')?.addEventListener('click', async () => {
    await refreshShell();
    toast('状态已刷新', 'ok', { timeout: 1500 });
    if (currentPage) await mount(currentPage);
  });

  document.getElementById('profile-select')?.addEventListener('change', async (event) => {
    const value = event.target.value;
    setState({ profile: value });
    try {
      await api.patch('/api/settings', { routingProfile: value });
      if (state.settings) state.settings.routingProfile = value;
      toast('路由档位已切换', 'ok', { timeout: 1800 });
    } catch (err) {
      toast(`切换失败：${err.message}`, 'err');
    }
  });

  window.addEventListener('hashchange', route);
  window.addEventListener('online', () => toast('网络已恢复', 'ok'));
  window.addEventListener('offline', () => toast('网络已断开', 'warn'));

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[app] 未处理的 Promise 拒绝', event.reason);
  });
}

async function boot() {
  hydrateIcons();
  bindGlobalUI();
  await refreshShell();
  await route();

  // 定期刷新顶栏状态（静默）
  refreshTimer = setInterval(() => {
    refreshShell().catch(() => {});
  }, 120_000);
  window.addEventListener('beforeunload', () => clearInterval(refreshTimer));
}

boot().catch((err) => {
  console.error('[app] 启动失败', err);
  const root = document.getElementById('page-root');
  if (root) {
    root.innerHTML = `<div class="page"><div class="empty">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">无法连接后端服务</div>
      <div class="empty-desc">${escapeHtml(err.message || String(err))}<br/>请确认已运行 <code>node server.mjs</code>。</div>
    </div></div>`;
  }
});

/* 供页面模块使用 */
export { currentPage };
