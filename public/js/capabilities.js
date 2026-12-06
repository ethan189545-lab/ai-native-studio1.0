/**
 * capabilities.js — AI Native 能力矩阵页（T4 / studio-ui）
 *
 * 数据全部来自 GET /api/capabilities：blocks（能力块，当前 26 项）、summary（动态统计）、
 * stats（真实运行/调用/成本/评测/审计链）、essences（智能内生/数据飞轮/人机协同/持续进化/可信底座）。
 * 状态徽标：done=已实现 / partial=部分实现 / demo=演示级；每项含说明、证据、跳转。
 */
import { api, ensureCss, escapeHtml, icon, toast, ui } from './core.js';

const CSS = '/css/studio.css';

const STATUS_META = {
  done: { label: '已实现', cls: 'cap-badge-done', weight: 1 },
  partial: { label: '部分实现', cls: 'cap-badge-partial', weight: 0.5 },
  demo: { label: '演示级', cls: 'cap-badge-demo', weight: 0.15 },
};

const s = {
  loading: true,
  error: null,
  data: null,
};

let rootEl = null;
let ctxRef = null;
let disposed = false;

function asList(value, ...keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function statusMeta(status) {
  return STATUS_META[status] || { label: status || '未知', cls: 'badge neutral', weight: 0 };
}

function pct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(1)}%`;
}

function fmtMoneyUsd(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n)) return '$—';
  if (n === 0) return '$0';
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function fmtTime(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function load() {
  s.loading = true;
  s.error = null;
  render();
  try {
    const data = await api.get('/api/capabilities');
    if (disposed) return;
    s.data = data || {};
    s.loading = false;
    render();
  } catch (err) {
    if (disposed) return;
    s.loading = false;
    s.error = err.message || String(err);
    s.data = null;
    render();
  }
}

/* ---------------- 计算 ---------------- */
function summaryOf(data) {
  const summary = data?.summary || {};
  const blocks = asList(data, 'blocks');
  const items = blocks.flatMap((b) => asList(b, 'items'));
  const count = (status) => items.filter((i) => i.status === status).length;
  const total = Number(summary.total) || items.length;
  const done = summary.done != null ? Number(summary.done) : count('done');
  const partial = summary.partial != null ? Number(summary.partial) : count('partial');
  const demo = summary.demo != null ? Number(summary.demo) : count('demo');
  const completionRate =
    summary.completionRate != null ? Number(summary.completionRate) : total ? done / total : 0;
  return { total, done, partial, demo, completionRate };
}

function blockStats(block) {
  const items = asList(block, 'items');
  const done = items.filter((i) => i.status === 'done').length;
  const partial = items.filter((i) => i.status === 'partial').length;
  const demo = items.filter((i) => i.status === 'demo').length;
  const weight = items.reduce((n, i) => n + statusMeta(i.status).weight, 0);
  return { total: items.length, done, partial, demo, weighted: items.length ? weight / items.length : 0 };
}

/* ---------------- 渲染 ---------------- */
function render() {
  if (!rootEl) return;
  if (s.loading) {
    rootEl.innerHTML = `<div class="page"><div class="studio-loading">${ui.spinner('lg')}<span>正在加载能力矩阵与实时统计…</span></div></div>`;
    return;
  }
  if (s.error) {
    rootEl.innerHTML = `<div class="page">
      <div class="empty">
        <div class="empty-icon">${icon('alert')}</div>
        <div class="empty-title">能力矩阵加载失败</div>
        <div class="empty-desc">${escapeHtml(s.error)}</div>
        <div class="empty-actions"><button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button></div>
      </div>
    </div>`;
    rootEl.querySelector('[data-retry]')?.addEventListener('click', load);
    return;
  }

  const data = s.data || {};
  const blocks = asList(data, 'blocks');
  const essenceList = asList(data, 'essences');
  const stats = data.stats || {};
  const sum = summaryOf(data);
  const ringPercent = Math.max(0, Math.min(1, sum.completionRate));

  if (!blocks.length) {
    rootEl.innerHTML = `<div class="page">${ui.empty({
      iconName: 'layers',
      title: '能力矩阵暂无数据',
      desc: '后端 /api/capabilities 未返回能力块定义。',
      actionsHtml: `<button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button>`,
    })}</div>`;
    rootEl.querySelector('[data-retry]')?.addEventListener('click', load);
    return;
  }

  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">AI Native 能力矩阵 <span class="badge brand">${sum.total} 项能力</span></div>
        <div class="page-sub">对照「智能内生 / 数据飞轮 / 人机协同 / 持续进化 + 可信底座」框架逐项自检：状态、实现说明、代码证据与相关页面入口均可跳转验证。</div>
      </div>
      <div class="page-actions">
        <button class="btn ghost" id="cap-refresh" type="button">${icon('refresh')}刷新</button>
        <button class="btn soft" id="cap-console" type="button">${icon('spark')}去工作台验证</button>
      </div>
    </div>

    <div class="cap-hero mb-16">
      <div>
        <div class="ch-kicker">AI NATIVE CAPABILITY MAP</div>
        <div class="ch-title">从「加 AI 功能」到「以模型为核心逻辑」</div>
        <div class="ch-desc">能力矩阵不是宣传页：每一项都对应真实代码路径与可点击验证的页面。完成度只统计「已实现」项，部分实现与演示级单独标注，避免夸大。</div>
      </div>
      <div class="ch-stats">
        <div class="ch-big">
          <div class="n" style="background:var(--grad-primary);-webkit-background-clip:text;background-clip:text;color:transparent">${sum.total}</div>
          <div class="l">能力项</div>
        </div>
        <div class="ch-big">
          <div class="n" style="color:var(--green)">${sum.done}</div>
          <div class="l">已实现</div>
        </div>
        <div class="ch-big">
          <div class="n" style="color:var(--amber)">${sum.partial}</div>
          <div class="l">部分实现</div>
        </div>
        <div class="ch-big">
          <div class="n" style="color:var(--pink)">${sum.demo}</div>
          <div class="l">演示级</div>
        </div>
        <div class="ch-ring" title="完成度 = 已实现项 / 总项数">
          ${ui.donut(ringPercent, { size: 74, color: '#8b7bff' })}
          <div class="studio-xs muted text-center" style="margin-top:2px">完成度 ${pct(sum.completionRate)}</div>
        </div>
      </div>
    </div>

    <div class="stat-grid mb-16">
      <div class="stat">
        <div class="stat-label">${icon('play', 'sm')}真实运行</div>
        <div class="stat-value">${Number(stats.runs) || 0}<span class="unit">次</span></div>
        <div class="stat-delta">完成 ${Number(stats.doneRuns) || 0} 次 · 路由档位 ${escapeHtml(String(stats.routingProfile || '—'))}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('cpu', 'sm')}模型调用</div>
        <div class="stat-value">${Number(stats.llmCalls) || 0}<span class="unit">次</span></div>
        <div class="stat-delta">工具调用 ${Number(stats.toolCalls) || 0} 次</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('zap', 'sm')}累计成本</div>
        <div class="stat-value">${fmtMoneyUsd(stats.costUsd)}</div>
        <div class="stat-delta">按目录单价估算</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('flask', 'sm')}评测</div>
        <div class="stat-value">${Number(stats.evals) || 0}<span class="unit">次</span></div>
        <div class="stat-delta">评测用例 ${Number(stats.evalCases) || 0} 条</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('thumbs-down', 'sm')}负反馈</div>
        <div class="stat-value">${Number(stats.negativeFeedback) || 0}</div>
        <div class="stat-delta">总反馈 ${Number(stats.feedback) || 0} 条</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('layers', 'sm')}提示词 / 工具</div>
        <div class="stat-value">${Number(stats.prompts) || 0}<span class="unit">/</span>${Number(stats.customTools) || 0}</div>
        <div class="stat-delta">版本化提示词 / 自定义工具</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('shield', 'sm')}审计链</div>
        <div class="stat-value" style="font-size:18px;color:${stats.auditOk ? 'var(--green)' : 'var(--red)'}">${stats.auditOk ? '完整' : '未校验'}</div>
        <div class="stat-delta">${Number(stats.auditCount) || 0} 条记录 · 哈希链</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('clock', 'sm')}统计时间</div>
        <div class="stat-value" style="font-size:14px;line-height:1.5">${escapeHtml(fmtTime(data.generatedAt))}</div>
        <div class="stat-delta">来自真实数据库聚合</div>
      </div>
    </div>

    <section class="section">
      <div class="section-title">${icon('spark', 'sm')}四本质 + 可信底座 <span class="sub">能力块对应关系（来自 /api/capabilities essences）</span></div>
      <div class="nature-grid">
        ${essenceList.length
          ? essenceList.map((e, index) => natureCardHtml(e, index)).join('')
          : blocks
              .map((b) => natureCardHtml({ title: b.title, desc: b.subtitle, blockIds: [b.id] }, 0))
              .join('')}
      </div>
    </section>

    <section class="section">
      <div class="section-title">${icon('layers', 'sm')}能力明细 <span class="sub">点击状态徽标说明 · 证据可核对 · 链接可跳转验证</span></div>
      ${blocks.map(blockCardHtml).join('')}
      <div class="studio-notice info">
        ${icon('info')}
        <div>状态口径：<b>已实现</b> = 有真实代码路径且可在页面验证；<b>部分实现</b> = 主链路可用但仍有明确缺口；<b>演示级</b> = 原型可演示、尚不足以支撑生产。能力矩阵数据由后端 /api/capabilities 返回，页面不写死数量与状态。</div>
      </div>
    </section>
  </div>`;

  bind();
}

function natureCardHtml(essence, index) {
  const colors = ['#8b7bff', '#5aa9ff', '#41d99e', '#f4b860', '#ff7ac2'];
  const color = colors[index % colors.length];
  const blockIds = asList(essence, 'blockIds');
  const data = s.data || {};
  const blocks = asList(data, 'blocks');
  const related = blocks.filter((b) => blockIds.includes(b.id));
  const relatedStatus = related.flatMap((b) => asList(b, 'items')).reduce(
    (acc, item) => {
      if (item.status === 'done') acc.done += 1;
      else if (item.status === 'partial') acc.partial += 1;
      else if (item.status === 'demo') acc.demo += 1;
      acc.total += 1;
      return acc;
    },
    { done: 0, partial: 0, demo: 0, total: 0 }
  );
  return `<div class="nature-card" style="--nature-color:${color};border-top-color:${color}">
    <div class="n-name"><span class="dot" style="background:${color}"></span>${escapeHtml(essence.title || '')}<span class="n-alias">${escapeHtml(essence.id || '')}</span></div>
    <div class="n-desc">${escapeHtml(essence.desc || '')}</div>
    <div class="n-blocks">
      ${blockIds
        .map((id) => {
          const block = blocks.find((b) => b.id === id);
          return `<button type="button" data-goto-block="${escapeHtml(id)}" title="跳转到能力块 ${escapeHtml(id)}">${escapeHtml(id)}${block ? ` · ${escapeHtml(block.title)}` : ''}</button>`;
        })
        .join('')}
    </div>
    ${relatedStatus.total
      ? `<div class="studio-xs muted mt-8">已实现 ${relatedStatus.done}/${relatedStatus.total}${relatedStatus.partial ? ` · 部分 ${relatedStatus.partial}` : ''}${relatedStatus.demo ? ` · 演示 ${relatedStatus.demo}` : ''}</div>`
      : ''}
  </div>`;
}

function blockCardHtml(block) {
  const items = asList(block, 'items');
  const st = blockStats(block);
  const color = block.color || '#8b7bff';
  return `<div class="card cap-block" id="cap-block-${escapeHtml(block.id)}">
    <div class="cap-block-head">
      <div class="cap-block-badge" style="background:${escapeHtml(color)}">${escapeHtml(block.id || '?')}</div>
      <div style="min-width:0">
        <div class="cap-block-title">${escapeHtml(block.title || '')}</div>
        <div class="cap-block-sub">${escapeHtml(block.subtitle || '')}</div>
      </div>
      <div class="cap-block-progress">
        <div class="p-val">已实现 ${st.done}/${st.total} · 部分 ${st.partial}${st.demo ? ` · 演示 ${st.demo}` : ''}</div>
        <div class="studio-meter" title="加权完成度：已实现=1、部分=0.5、演示=0.15"><i class="studio-meter-fill" style="width:${(st.weighted * 100).toFixed(1)}%;background:linear-gradient(90deg, ${escapeHtml(color)}, rgba(69,227,196,.85))"></i></div>
      </div>
    </div>
    <div class="cap-items">
      ${items.map(itemHtml).join('')}
    </div>
  </div>`;
}

function itemHtml(item) {
  const meta = statusMeta(item.status);
  const links = asList(item, 'links');
  return `<div class="cap-item">
    <div class="ci-head">
      <span class="badge ${meta.cls}">${escapeHtml(meta.label)}</span>
      <span class="ci-title">${escapeHtml(item.title || '')}</span>
      <span class="ci-id">${escapeHtml(item.id || '')}</span>
    </div>
    <div class="ci-detail">${escapeHtml(item.detail || '')}</div>
    ${item.evidence ? `<div class="ci-evidence">${icon('code', 'sm')} ${escapeHtml(item.evidence)}</div>` : ''}
    ${links.length
      ? `<div class="ci-links">${links
          .map((link) => {
            const route = link.route || '#/console';
            return `<button class="btn ghost sm" type="button" data-route="${escapeHtml(route)}">${escapeHtml(link.label || '查看')}${icon('arrow-right', 'sm')}</button>`;
          })
          .join('')}</div>`
      : ''}
  </div>`;
}

function bind() {
  rootEl.querySelector('#cap-refresh')?.addEventListener('click', () => {
    load();
    toast('正在刷新能力矩阵', 'info', { timeout: 1200 });
  });
  rootEl.querySelector('#cap-console')?.addEventListener('click', () => ctxRef?.navigate?.('console'));
  rootEl.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.getAttribute('data-route') || '#/console';
      const page = String(route).replace(/^#\//, '').split('?')[0];
      ctxRef?.navigate?.(page);
    });
  });
  rootEl.querySelectorAll('[data-goto-block]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-goto-block');
      const target = document.getElementById(`cap-block-${id}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.style.transition = 'box-shadow .6s ease';
        target.style.boxShadow = '0 0 0 2px rgba(139,123,255,.55)';
        setTimeout(() => {
          target.style.boxShadow = '';
        }, 1400);
      }
    });
  });
}

export async function mount(root, ctx) {
  rootEl = root;
  ctxRef = ctx || null;
  disposed = false;
  ensureCss(CSS);
  s.loading = true;
  s.error = null;
  s.data = null;
  render();
  await load();
  return () => {
    disposed = true;
    rootEl = null;
    ctxRef = null;
  };
}
