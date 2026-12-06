/**
 * memory.js — 长期记忆管理页（T4 / studio-ui）
 *
 * 功能：全局 / 任务 / 会话三种作用域 tabs、关键词搜索、状态筛选、新增/编辑/删除/归档、
 *      类型与重要性、记忆检索测试。
 * 接口：GET/POST /api/memory、PATCH/DELETE /api/memory/:id、POST /api/memory/search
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
} from './core.js';

const CSS = '/css/studio.css';

const SCOPES = [
  { id: 'global', label: '全局记忆', icon: 'globe', desc: '跨任务长期有效：用户偏好、业务事实' },
  { id: 'task', label: '任务记忆', icon: 'layers', desc: '任务级上下文：当前目标、阶段性结论' },
  { id: 'session', label: '会话记忆', icon: 'chat', desc: '单个会话内：上下文与临时约定' },
];
const KINDS = [
  { id: 'preference', label: '偏好', tone: 'brand' },
  { id: 'fact', label: '事实', tone: 'info' },
  { id: 'decision', label: '决策', tone: 'ok' },
  { id: 'lesson', label: '经验', tone: 'warn' },
  { id: 'note', label: '备注', tone: 'neutral' },
];

const s = {
  loading: true,
  error: null,
  scope: 'global',
  q: '',
  status: 'all',
  memories: [],
  search: { query: '', scope: 'all', running: false, result: null, error: null },
};

let rootEl = null;
let disposed = false;

/* ---------------- 数据 ---------------- */
function asList(value, ...keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function kindMeta(kind) {
  return KINDS.find((k) => k.id === kind) || { id: kind || 'note', label: kind || '备注', tone: 'neutral' };
}

function scopeLabel(scope) {
  return SCOPES.find((x) => x.id === scope)?.label || scope || '未知';
}

function sortMemories(items) {
  return [...items].sort((a, b) => {
    const ta = new Date(b.updatedAt || b.createdAt || 0).getTime();
    const tb = new Date(a.updatedAt || a.createdAt || 0).getTime();
    return ta - tb;
  });
}

async function loadMemories() {
  s.loading = true;
  s.error = null;
  render();
  try {
    const [activeData, archivedData] = await Promise.all([
      api.get('/api/memory?status=active'),
      api.get('/api/memory?status=archived'),
    ]);
    if (disposed) return;
    const map = new Map();
    for (const item of [...asList(activeData, 'memories', 'items'), ...asList(archivedData, 'memories', 'items')]) {
      if (item?.id) map.set(item.id, item);
    }
    s.memories = sortMemories([...map.values()]);
    s.loading = false;
    render();
  } catch (err) {
    if (disposed) return;
    s.loading = false;
    s.error = err.message || String(err);
    s.memories = [];
    render();
  }
}

/* ---------------- 过滤 ---------------- */
function filtered() {
  const keyword = s.q.trim().toLowerCase();
  return s.memories.filter((m) => {
    if ((m.scope || 'global') !== s.scope) return false;
    if (s.status !== 'all' && (m.status || 'active') !== s.status) return false;
    if (keyword) {
      const hay = `${m.content || ''} ${kindMeta(m.kind).label} ${m.source || ''}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });
}

function scopeCount(scopeId) {
  return s.memories.filter(
    (m) =>
      (m.scope || 'global') === scopeId &&
      (s.status === 'all' || (m.status || 'active') === s.status),
  ).length;
}

/* ---------------- 渲染 ---------------- */
function render() {
  if (!rootEl) return;
  if (s.loading || s.error) {
    rootEl.innerHTML = `<div class="page">${
      s.loading
        ? `<div class="studio-loading">${ui.spinner('lg')}<span>正在加载记忆库…</span></div>`
        : `<div class="empty">
            <div class="empty-icon">${icon('alert')}</div>
            <div class="empty-title">记忆加载失败</div>
            <div class="empty-desc">${escapeHtml(s.error)}</div>
            <div class="empty-actions"><button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button></div>
          </div>`
    }</div>`;
    rootEl.querySelector('[data-retry]')?.addEventListener('click', loadMemories);
    return;
  }

  const items = filtered();
  const scope = SCOPES.find((x) => x.id === s.scope);
  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">长期记忆</div>
        <div class="page-sub">Agent 会按作用域检索并注入记忆：全局跨任务生效，任务记忆随任务结束沉淀，会话记忆只在本会话内使用。${escapeHtml(scope?.desc || '')}</div>
      </div>
      <div class="page-actions">
        <button class="btn soft" id="mem-new" type="button">${icon('plus')}新增记忆</button>
        <button class="btn ghost icon" id="mem-refresh" type="button" title="刷新记忆">${icon('refresh')}</button>
      </div>
    </div>

    <div class="split">
      <div style="min-width:0">
        <div class="row between wrap mb-12" style="gap:10px">
          <div class="tabs" id="mem-tabs">
            ${SCOPES.map(
              (sc) =>
                `<button class="tab ${sc.id === s.scope ? 'active' : ''}" data-scope="${sc.id}" type="button">${icon(sc.icon, 'sm')}${sc.label}<span class="count">${scopeCount(sc.id)}</span></button>`
            ).join('')}
          </div>
          <div class="studio-toolbar">
            <input class="input" id="mem-q" type="search" placeholder="搜索内容 / 类型…" value="${escapeHtml(s.q)}" style="width:210px" />
            <select class="select" id="mem-status" style="width:118px">
              <option value="all" ${s.status === 'all' ? 'selected' : ''}>全部状态</option>
              <option value="active" ${s.status === 'active' ? 'selected' : ''}>活跃</option>
              <option value="archived" ${s.status === 'archived' ? 'selected' : ''}>已归档</option>
            </select>
          </div>
        </div>
        <div id="mem-list">${listHtml(items)}</div>
      </div>

      <aside class="side-panel">
        <div class="card" id="mem-search-card"></div>
        <div class="card">
          <div class="card-head"><div class="card-title">记忆机制</div></div>
          <div class="card-body">
            <div class="studio-kv">
              <div class="studio-kv-row"><span class="k">抽取时机</span><span class="v">每轮任务结束后自动抽取 ≤3 条</span></div>
              <div class="studio-kv-row"><span class="k">召回时机</span><span class="v">新任务开始时按相关性注入 ≤6 条</span></div>
              <div class="studio-kv-row"><span class="k">开关</span><span class="v">设置页「自动记忆 autoMemory」</span></div>
            </div>
            <div class="hint mt-12">重要性 1~5 会影响召回排序；已归档记忆默认不参与召回。</div>
          </div>
        </div>
      </aside>
    </div>
  </div>`;

  bindPage(items);
  renderSearchCard();
}

function listHtml(items) {
  if (!items.length) {
    if (s.q || s.status !== 'all') {
      return `<div class="empty">
        <div class="empty-icon">${icon('search')}</div>
        <div class="empty-title">没有匹配的记忆</div>
        <div class="empty-desc">尝试清空搜索关键词，或切换状态筛选。</div>
        <div class="empty-actions"><button class="btn soft sm" type="button" id="mem-clear-filter">清空筛选</button></div>
      </div>`;
    }
    return `<div class="empty">
      <div class="empty-icon">${icon('brain')}</div>
      <div class="empty-title">「${escapeHtml(scopeLabel(s.scope))}」还没有内容</div>
      <div class="empty-desc">Agent 在任务中会自动沉淀记忆；也可以手动添加一条，例如用户偏好、业务事实或已经确定下来的决策。</div>
      <div class="empty-actions"><button class="btn primary" type="button" id="mem-empty-new">${icon('plus')}新增记忆</button></div>
    </div>`;
  }
  return `<div class="memory-list">${items
    .map((m) => {
      const kind = kindMeta(m.kind);
      const importance = Math.max(1, Math.min(5, Number(m.importance) || 3));
      const archived = (m.status || 'active') === 'archived';
      return `<div class="mem-card" data-id="${escapeHtml(m.id)}">
        <div class="m-head">
          ${ui.badge(scopeLabel(m.scope), 'neutral')}
          ${ui.badge(kind.label, kind.tone)}
          <span class="studio-inline-meta"><span class="imp-dots">${[1, 2, 3, 4, 5]
            .map((n) => `<i class="${n <= importance ? 'on' : ''}"></i>`)
            .join('')}</span>重要性 ${importance}</span>
          ${archived ? ui.badge('已归档', 'warn') : ui.badge('活跃', 'ok')}
          <span class="flex-1"></span>
          <span class="studio-inline-meta">${escapeHtml(fmtTime(m.updatedAt || m.createdAt))}</span>
        </div>
        <div class="m-content">${escapeHtml(m.content || '')}</div>
        <div class="m-foot">
          ${m.source ? `<span>来源：${escapeHtml(m.source)}</span>` : ''}
          ${m.sessionId ? `<span class="mono">session: ${escapeHtml(String(m.sessionId).slice(0, 18))}</span>` : ''}
          ${m.runId ? `<span class="mono">run: ${escapeHtml(String(m.runId).slice(0, 18))}</span>` : ''}
          <span class="spacer"></span>
          <button class="btn ghost sm" type="button" data-edit="${escapeHtml(m.id)}">${icon('edit')}编辑</button>
          <button class="btn ghost sm" type="button" data-archive="${escapeHtml(m.id)}">${archived ? '恢复' : '归档'}</button>
          <button class="btn danger sm" type="button" data-del="${escapeHtml(m.id)}">${icon('trash')}删除</button>
        </div>
      </div>`;
    })
    .join('')}</div>`;
}

function bindPage(items) {
  rootEl.querySelector('#mem-refresh')?.addEventListener('click', () => {
    loadMemories();
    toast('正在刷新记忆', 'info', { timeout: 1200 });
  });
  rootEl.querySelector('#mem-new')?.addEventListener('click', () => openMemoryModal());
  rootEl.querySelector('#mem-empty-new')?.addEventListener('click', () => openMemoryModal());
  rootEl.querySelector('#mem-clear-filter')?.addEventListener('click', () => {
    s.q = '';
    s.status = 'all';
    render();
  });
  rootEl.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      s.scope = btn.getAttribute('data-scope');
      render();
    });
  });
  const qInput = rootEl.querySelector('#mem-q');
  qInput?.addEventListener('input', (event) => {
    s.q = event.target.value;
    const filteredItems = filtered();
    const list = rootEl.querySelector('#mem-list');
    if (list) {
      list.innerHTML = listHtml(filteredItems);
      bindListActions(filteredItems);
    }
    rootEl.querySelectorAll('[data-scope]').forEach((btn) => {
      const sc = btn.getAttribute('data-scope');
      const count = btn.querySelector('.count');
      if (count) count.textContent = String(scopeCount(sc));
    });
  });
  rootEl.querySelector('#mem-status')?.addEventListener('change', (event) => {
    s.status = event.target.value;
    render();
  });
  bindListActions(items);
}

function bindListActions(items) {
  rootEl.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mem = items.find((m) => m.id === btn.getAttribute('data-edit'));
      if (mem) openMemoryModal(mem);
    });
  });
  rootEl.querySelectorAll('[data-archive]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-archive');
      const mem = s.memories.find((m) => m.id === id);
      if (!mem) return;
      const archived = (mem.status || 'active') === 'archived';
      try {
        await api.patch(`/api/memory/${encodeURIComponent(id)}`, { status: archived ? 'active' : 'archived' });
        toast(archived ? '记忆已恢复' : '记忆已归档', 'ok');
        await loadMemories();
      } catch (err) {
        toast(`操作失败：${err.message}`, 'err');
      }
    });
  });
  rootEl.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del');
      const mem = s.memories.find((m) => m.id === id);
      const ok = await confirmDialog({
        title: '删除记忆',
        message: `确定删除这条记忆吗？\n「${mem?.content?.slice(0, 60) || id}」删除后不再参与召回，且无法恢复。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/memory/${encodeURIComponent(id)}`);
        toast('记忆已删除', 'ok');
        await loadMemories();
      } catch (err) {
        toast(`删除失败：${err.message}`, 'err');
      }
    });
  });
}

function renderSearchCard() {
  const card = rootEl?.querySelector('#mem-search-card');
  if (!card) return;
  const result = s.search.result;
  let resultHtml = '';
  if (s.search.error) {
    resultHtml = `<div class="studio-notice danger">${icon('alert')}<div>检索失败：${escapeHtml(s.search.error)}</div></div>`;
  } else if (s.search.running) {
    resultHtml = `<div class="studio-loading" style="padding:22px 10px">${ui.spinner()}<span>检索中…</span></div>`;
  } else if (result) {
    const items = asList(result, 'results', 'items');
    if (!items.length) {
      resultHtml = `<div class="hint">没有命中相关记忆。可尝试更具体的关键词，或先新增一条记忆。</div>`;
    } else {
      resultHtml = `<div class="memory-list" style="gap:7px">${items
        .map((r) => {
          const score = Number(r.score);
          return `<div class="mem-card" style="padding:9px 11px">
            <div class="m-head" style="margin-bottom:4px">
              ${ui.badge(scopeLabel(r.scope), 'neutral')}
              ${ui.badge(kindMeta(r.kind).label, kindMeta(r.kind).tone)}
              ${Number.isFinite(score) ? `<span class="mono text-amber" style="margin-left:auto">${score.toFixed(2)}</span>` : ''}
            </div>
            <div class="m-content" style="font-size:12px">${escapeHtml(r.content || '')}</div>
          </div>`;
        })
        .join('')}</div>`;
    }
  }

  card.innerHTML = `
    <div class="card-head"><div class="card-title">记忆检索测试 <span class="sub">POST /api/memory/search</span></div></div>
    <div class="card-body">
      <form id="mem-search-form" class="col gap-sm">
        <input class="input" name="query" type="search" placeholder="输入问题，例如「用户偏好什么输出格式」" value="${escapeHtml(s.search.query)}" />
        <select class="select" name="scope">
          <option value="all" ${s.search.scope === 'all' ? 'selected' : ''}>全部作用域</option>
          ${SCOPES.map((sc) => `<option value="${sc.id}" ${s.search.scope === sc.id ? 'selected' : ''}>${sc.label}</option>`).join('')}
        </select>
        <button class="btn soft block" type="submit" ${s.search.running ? 'disabled' : ''}>${icon('search')}检索记忆</button>
      </form>
      <div class="divider"></div>
      ${resultHtml}
    </div>`;

  const form = card.querySelector('#mem-search-form');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = form.querySelector('[name="query"]').value.trim();
    if (!query) {
      toast('请输入检索内容', 'warn');
      return;
    }
    s.search.query = query;
    s.search.scope = form.querySelector('[name="scope"]').value;
    runSearch();
  });
  form?.querySelector('[name="query"]')?.addEventListener('input', (event) => {
    s.search.query = event.target.value;
  });
}

async function runSearch() {
  s.search.running = true;
  s.search.error = null;
  s.search.result = null;
  renderSearchCard();
  try {
    const body = { query: s.search.query };
    if (s.search.scope !== 'all') body.scope = s.search.scope;
    const result = await api.post('/api/memory/search', body);
    if (disposed) return;
    s.search.running = false;
    s.search.result = result || {};
    renderSearchCard();
  } catch (err) {
    if (disposed) return;
    s.search.running = false;
    s.search.error = err.message || String(err);
    renderSearchCard();
  }
}

/* ---------------- 弹窗 ---------------- */
function openMemoryModal(existing = null) {
  const isEdit = Boolean(existing);
  const currentScope = existing?.scope || s.scope;
  const currentKind = existing?.kind || 'preference';
  const currentImportance = Math.max(1, Math.min(5, Number(existing?.importance) || 3));
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field">
        <label class="label">作用域<span class="req">*</span></label>
        <select class="select" name="scope">
          ${SCOPES.map((sc) => `<option value="${sc.id}" ${sc.id === currentScope ? 'selected' : ''}>${sc.label}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="label">类型</label>
        <select class="select" name="kind">
          ${KINDS.map((k) => `<option value="${k.id}" ${k.id === currentKind ? 'selected' : ''}>${k.label}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="label">重要性</label>
        <select class="select" name="importance">
          ${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${n === currentImportance ? 'selected' : ''}>${n} · ${['很差', '较低', '一般', '重要', '非常重要'][n - 1]}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="label">会话 ID（会话作用域可选）</label>
        <input class="input" name="sessionId" placeholder="留空则由系统关联当前会话" value="${escapeHtml(existing?.sessionId || '')}" />
      </div>
      <div class="field span-2">
        <label class="label">记忆内容<span class="req">*</span></label>
        <textarea class="textarea" name="content" rows="5" placeholder="一句话，具体、可复用。例如：用户偏好先给结论、再给依据。">${escapeHtml(existing?.content || '')}</textarea>
      </div>
    </div>
    <div class="hint">记忆会参与后续任务的召回与注入，请只记录对后续工作有帮助、且可公开使用的信息。</div>`;

  modal({
    title: isEdit ? '编辑记忆' : '新增记忆',
    body,
    width: 560,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: isEdit ? '保存修改' : '创建记忆',
        cls: 'primary',
        onClick: async () => {
          const payload = {
            scope: body.querySelector('[name="scope"]').value,
            kind: body.querySelector('[name="kind"]').value,
            importance: Number(body.querySelector('[name="importance"]').value) || 3,
            content: body.querySelector('[name="content"]').value.trim(),
            sessionId: body.querySelector('[name="sessionId"]').value.trim() || undefined,
          };
          if (!payload.content) {
            toast('请填写记忆内容', 'warn');
            return false;
          }
          try {
            if (isEdit) {
              await api.patch(`/api/memory/${encodeURIComponent(existing.id)}`, payload);
              toast('记忆已更新', 'ok');
            } else {
              await api.post('/api/memory', payload);
              toast('记忆已创建', 'ok');
            }
            s.scope = payload.scope;
            await loadMemories();
            return true;
          } catch (err) {
            toast(`${isEdit ? '保存' : '创建'}失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
  setTimeout(() => body.querySelector('[name="content"]')?.focus(), 30);
}

/* ---------------- 工具 ---------------- */
function fmtTime(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------------- 入口 ---------------- */
export async function mount(root, ctx) {
  rootEl = root;
  disposed = false;
  ensureCss(CSS);
  s.loading = true;
  s.error = null;
  s.memories = [];
  s.q = '';
  s.status = 'all';
  s.scope = 'global';
  s.search = { query: '', scope: 'all', running: false, result: null, error: null };
  render();
  await loadMemories();
  return () => {
    disposed = true;
    rootEl = null;
  };
}
