/**
 * observability.js — 可观测性页（T4 / studio-ui）
 *
 * 功能：指标卡（调用/成功率/P50-P95/token/成本/降级/审批/引用覆盖率）、SVG 时间序列、
 *      按供应商成本占比、trace 列表 + 详情抽屉（瀑布流）、审计链校验与 JSONL 导出、错误筛选。
 * 接口：GET /api/metrics、GET /api/traces、GET /api/audit、GET /api/audit/export
 */
import {
  api,
  ensureCss,
  escapeHtml,
  icon,
  drawer,
  toast,
  ui,
  state,
} from './core.js';

const CSS = '/css/studio.css';
const WINDOWS = [
  { id: '24h', label: '近 24 小时' },
  { id: '7d', label: '近 7 天' },
  { id: 'all', label: '全部' },
];
const KIND_LABELS = {
  run: '运行',
  llm: '模型',
  tool: '工具',
  approval: '审批',
  retrieval: '检索',
  memory: '记忆',
  agent: '子代理',
};
const RISK_LABELS = { low: '低', medium: '中', high: '高' };

const s = {
  window: '24h',
  metrics: { loading: true, error: null, data: null, citation: null },
  traces: { loading: true, error: null, items: [], status: 'all', limit: 50 },
  audit: { loading: true, error: null, items: [], chain: null, risk: '', limit: 50 },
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

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pct(value, digits = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) <= 1) return `${(n * 100).toFixed(digits)}%`;
  return `${n.toFixed(digits)}%`;
}

function fmtNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN');
}

function fmtMs(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (n >= 60000) return `${(n / 60000).toFixed(1)}min`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}s`;
  return `${Math.round(n)}ms`;
}

function fmtTokens(v) {
  const n = Number(v) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function fmtMoney(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n)) return '$—';
  if (n === 0) return '$0';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function fmtDate(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function statusBadge(status) {
  if (status === 'ok') return ui.badge('成功', 'ok');
  if (status === 'error') return ui.badge('错误', 'err');
  if (status === 'pending') return ui.badge('进行中', 'info');
  return ui.badge(status || '未知', 'neutral');
}

function riskBadge(risk) {
  const tone = risk === 'high' ? 'err' : risk === 'medium' ? 'warn' : 'neutral';
  return ui.badge(RISK_LABELS[risk] || risk || '低', tone);
}

function emptyBox(title, desc, iconName = 'activity', actionsHtml = '') {
  return ui.empty({ iconName, title, desc, actionsHtml });
}

/* ---------------- 指标 ---------------- */
async function loadMetrics() {
  s.metrics.loading = true;
  s.metrics.error = null;
  renderMetricsSection();
  try {
    const [data, runsData] = await Promise.all([
      api.get(`/api/metrics?window=${encodeURIComponent(s.window)}`),
      api.get('/api/runs?limit=100').catch(() => null),
    ]);
    if (disposed) return;
    s.metrics.data = data || {};
    s.metrics.citation = computeCitationCoverage(runsData);
    s.metrics.loading = false;
    renderMetricsSection();
  } catch (err) {
    if (disposed) return;
    s.metrics.loading = false;
    s.metrics.error = err.message || String(err);
    s.metrics.data = null;
    s.metrics.citation = null;
    renderMetricsSection();
  }
}

/** 引用覆盖率：按窗口统计「已完成的 run 中带 citations 的比例」（后端 metrics 暂未聚合该字段时前端补算） */
function computeCitationCoverage(runs) {
  const list = asList(runs, 'runs', 'items');
  if (!list.length) return null;
  const windowMs = s.window === '24h' ? 86400000 : s.window === '7d' ? 7 * 86400000 : null;
  const since = windowMs ? Date.now() - windowMs : null;
  const done = list.filter((run) => {
    if (run?.status !== 'done') return false;
    if (!since) return true;
    const t = Date.parse(run.startedAt || run.createdAt || '');
    return Number.isFinite(t) && t >= since;
  });
  if (!done.length) return null;
  const cited = done.filter((run) => Array.isArray(run.citations) && run.citations.length > 0).length;
  return { rate: cited / done.length, cited, total: done.length };
}

function renderMetricsSection() {
  const host = rootEl?.querySelector('#obs-metrics');
  if (!host) return;
  const tabs = `<div class="tabs" id="obs-window-tabs">${WINDOWS.map(
    (w) => `<button class="tab ${w.id === s.window ? 'active' : ''}" type="button" data-window="${w.id}">${w.label}</button>`
  ).join('')}</div>`;
  const head = `<div class="row between wrap mb-12">
      <div class="section-title" style="margin:0">${icon('activity', 'sm')}运行指标 <span class="sub">从 runs / llm_calls / tool_calls 聚合</span></div>
      <div class="row gap-sm">${tabs}</div>
    </div>`;

  let body = '';
  if (s.metrics.loading) {
    body = `<div class="stat-grid">${Array.from({ length: 8 })
      .map(() => `<div class="stat">${ui.skeleton('60%', 10)}<div class="mt-8">${ui.skeleton('42%', 22)}</div></div>`)
      .join('')}</div>`;
  } else if (s.metrics.error) {
    body = `<div class="empty">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">指标加载失败</div>
      <div class="empty-desc">${escapeHtml(s.metrics.error)}</div>
      <div class="empty-actions"><button class="btn soft" type="button" data-retry-metrics="1">${icon('refresh')}重试</button></div>
    </div>`;
  } else {
    const data = s.metrics.data || {};
    const totals = data.totals || {};
    const citationMetric = s.metrics.citation;
    const citation = totals.citationCoverage ?? totals.citationRate ?? citationMetric?.rate;
    const approvals = num(totals.approvals);
    const denials = num(totals.denials);
    body = `<div class="stat-grid">
      <div class="stat">
        <div class="stat-label">${icon('play', 'sm')}运行数</div>
        <div class="stat-value">${fmtNum(totals.runs)}<span class="unit">次</span></div>
        <div class="stat-delta">模型调用 ${fmtNum(totals.llmCalls)} · 工具 ${fmtNum(totals.toolCalls)}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('check', 'sm')}成功率</div>
        <div class="stat-value">${pct(totals.successRate)}</div>
        <div class="stat-delta ${num(totals.errors) ? 'down' : ''}">错误 ${fmtNum(totals.errors)} 次</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('clock', 'sm')}延迟 P50 / P95</div>
        <div class="stat-value" style="font-size:18px">${fmtMs(totals.p50)} <span class="unit">/</span> ${fmtMs(totals.p95)}</div>
        <div class="stat-delta">平均 ${fmtMs(totals.avgLatencyMs)}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('cpu', 'sm')}Token</div>
        <div class="stat-value">${fmtTokens(totals.tokens)}</div>
        <div class="stat-delta">输入+输出累计</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('zap', 'sm')}成本</div>
        <div class="stat-value">${fmtMoney(totals.costUsd)}</div>
        <div class="stat-delta">按目录单价估算</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('refresh', 'sm')}降级次数</div>
        <div class="stat-value">${fmtNum(totals.fallbacks)}</div>
        <div class="stat-delta">路由失败自动切换</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('shield', 'sm')}审批 / 拒绝</div>
        <div class="stat-value">${fmtNum(approvals)}<span class="unit">/</span>${fmtNum(denials)}</div>
        <div class="stat-delta">高风险工具人工确认</div>
      </div>
      <div class="stat" title="${citationMetric ? `按窗口内已完成的 ${citationMetric.total} 次运行统计：${citationMetric.cited} 次带引用` : '按窗口内已完成运行的 citations 统计；暂无数据时显示 —'}">
        <div class="stat-label">${icon('link', 'sm')}引用覆盖率</div>
        <div class="stat-value">${citation == null ? '—' : pct(citation)}</div>
        <div class="stat-delta">${citationMetric ? `带引用 ${citationMetric.cited}/${citationMetric.total} 次运行` : '回答带知识引用的比例'}</div>
      </div>
    </div>
    <div class="chart-grid mt-12" id="obs-charts">${chartsHtml(data)}</div>
    <div class="grid grid-2 mt-12" style="align-items:start">
      ${providerCostCardHtml(data)}
      ${topModelsCardHtml(data)}
    </div>`;
  }
  host.innerHTML = head + body;
  host.querySelectorAll('[data-window]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const w = btn.getAttribute('data-window');
      if (w === s.window) return;
      s.window = w;
      loadMetrics();
    });
  });
  host.querySelector('[data-retry-metrics]')?.addEventListener('click', loadMetrics);
  host.querySelector('[data-go-console]')?.addEventListener('click', () => ctxRef?.navigate?.('console'));
}

function downsample(series, max = 12) {
  const items = series.map((row) => ({
    ts: row?.ts,
    calls: num(row?.calls),
    tokens: num(row?.tokens),
    costUsd: num(row?.costUsd),
    errorRate: num(row?.errorRate),
  }));
  if (items.length <= max) return items;
  const size = Math.ceil(items.length / max);
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    out.push({
      ts: chunk[0]?.ts,
      calls: chunk.reduce((n, c) => n + c.calls, 0),
      tokens: chunk.reduce((n, c) => n + c.tokens, 0),
      costUsd: chunk.reduce((n, c) => n + c.costUsd, 0),
      errorRate: chunk.reduce((n, c) => n + c.errorRate, 0) / chunk.length,
    });
  }
  return out;
}

function seriesLabel(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts).slice(-5);
  const pad = (n) => String(n).padStart(2, '0');
  if (s.window === '24h') return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function chartCardHtml(title, valueHtml, chartHtml, footLeft, footRight) {
  return `<div class="card chart-card">
    <div class="card-body">
      <div class="chart-head"><span class="chart-title">${title}</span><span class="chart-value">${valueHtml}</span></div>
      ${chartHtml}
      <div class="chart-foot"><span>${footLeft || ''}</span><span>${footRight || ''}</span></div>
    </div>
  </div>`;
}

/** 自绘 SVG 柱状图（时间序列）：viewBox 等比缩放，标签可读；悬停显示具体数值。 */
function barSeriesSvg(labels, values, { color = '#5aa9ff', fmtValue = (v) => String(v) } = {}) {
  const n = values.length;
  if (!n) return '<div class="hint">暂无数据</div>';
  const W = 640;
  const H = 168;
  const padT = 10;
  const padB = 22;
  const padL = 4;
  const padR = 4;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const max = Math.max(...values, 1);
  const step = chartW / n;
  const barW = Math.min(Math.max(step * 0.55, 2), 44);
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const y = padT + (chartH / 4) * i;
    grid += `<line x1="${padL}" y1="${y.toFixed(2)}" x2="${W - padR}" y2="${y.toFixed(2)}" stroke="rgba(255,255,255,0.055)" stroke-width="1"/>`;
  }
  let bars = '';
  values.forEach((value, i) => {
    const h = value > 0 ? Math.max((value / max) * chartH, 2) : 0;
    const x = padL + i * step + (step - barW) / 2;
    const y = padT + chartH - h;
    bars += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="${color}" opacity="${value > 0 ? 0.92 : 0.14}"><title>${escapeHtml(labels[i] || '')}: ${escapeHtml(fmtValue(value))}</title></rect>`;
  });
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  let labelSvg = '';
  labels.forEach((label, i) => {
    if (i % labelEvery !== 0 && i !== n - 1) return;
    const x = padL + i * step + step / 2;
    labelSvg += `<text x="${x.toFixed(1)}" y="${H - 7}" font-size="10" fill="#6d7590" text-anchor="middle">${escapeHtml(label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" preserveAspectRatio="xMidYMid meet" role="img" aria-label="时间序列柱状图">${grid}${bars}${labelSvg}</svg>`;
}

function chartsHtml(data) {
  const series = downsample(asList(data, 'series'));
  if (!series.length) {
    return `<div class="card" style="grid-column:1/-1"><div class="card-body">${emptyBox(
      '暂无时间序列数据',
      '窗口内还没有运行记录。去工作台发起一次真实任务后，这里会出现按小时聚合的调用量、token 与成本曲线。',
      'activity',
      `<button class="btn soft sm" type="button" data-go-console="1">去工作台</button>`
    )}</div></div>`;
  }
  const calls = series.map((x) => x.calls);
  const errorRates = series.map((x) => x.errorRate);
  const tokens = series.map((x) => x.tokens);
  const costs = series.map((x) => x.costUsd);
  const labels = series.map((x) => seriesLabel(x.ts));
  const totalCalls = calls.reduce((a, b) => a + b, 0);
  const totalTokens = tokens.reduce((a, b) => a + b, 0);
  const totalCost = costs.reduce((a, b) => a + b, 0);
  const latestError = errorRates.length ? errorRates[errorRates.length - 1] : 0;
  return [
    chartCardHtml(
      '调用量趋势',
      `${fmtNum(totalCalls)}<span class="unit"> 次</span>`,
      ui.sparkline(calls, { height: 54, color: '#8b7bff' }),
      '按小时分桶',
      `${series.length} 个数据点`
    ),
    chartCardHtml(
      '错误率趋势',
      pct(latestError),
      ui.sparkline(errorRates, { height: 54, color: '#ff6b7a' }),
      '最近一个分桶',
      '包含失败调用'
    ),
    chartCardHtml(
      'Token 用量（每桶）',
      `${fmtTokens(totalTokens)}<span class="unit"> tokens</span>`,
      barSeriesSvg(labels, tokens, { color: '#5aa9ff', fmtValue: (v) => `${fmtTokens(v)} tokens` }),
      '输入 + 输出',
      '单位：token'
    ),
    chartCardHtml(
      '成本（每桶）',
      `${fmtMoney(totalCost)}`,
      barSeriesSvg(labels, costs, { color: '#f4b860', fmtValue: (v) => fmtMoney(v) }),
      '按目录单价估算',
      '单位：USD'
    ),
  ].join('');
}

function providerCostCardHtml(data) {
  const rows = asList(data, 'byProvider', 'providers').map((p) => ({
    providerId: p.providerId || p.id,
    calls: num(p.calls),
    tokens: num(p.tokens),
    costUsd: num(p.costUsd),
    errorRate: num(p.errorRate),
  }));
  if (!rows.length) {
    return `<div class="card"><div class="card-head"><div class="card-title">按供应商成本</div></div><div class="card-body">${emptyBox(
      '暂无供应商数据',
      '窗口内还没有模型调用记录。',
      'database'
    )}</div></div>`;
  }
  const maxCost = Math.max(...rows.map((r) => r.costUsd), 0.000001);
  const totalCost = rows.reduce((n, r) => n + r.costUsd, 0);
  const providerMeta = (id) => state.models?.providers?.find((p) => p.id === id) || {};
  return `<div class="card">
    <div class="card-head"><div class="card-title">按供应商成本 <span class="sub">总计 ${fmtMoney(totalCost)}</span></div></div>
    <div class="card-body">
      <div class="cost-list">${rows
        .map((r) => {
          const meta = providerMeta(r.providerId);
          const width = Math.max(2, (r.costUsd / maxCost) * 100);
          return `<div class="cost-row">
            <div class="c-name"><span class="dot" style="background:${escapeHtml(meta.accent || '#8b7bff')}"></span><span>${escapeHtml(meta.name || r.providerId)}</span></div>
            <div class="c-bar"><i style="width:${width.toFixed(1)}%;background:linear-gradient(90deg, ${escapeHtml(meta.accent || '#8b7bff')}, rgba(69,227,196,.85))"></i></div>
            <div class="c-val">${fmtMoney(r.costUsd)}<br/>${fmtNum(r.calls)} 次 · ${fmtTokens(r.tokens)}<br/>错误率 ${pct(r.errorRate)}</div>
          </div>`;
        })
        .join('')}</div>
    </div>
  </div>`;
}

function topModelsCardHtml(data) {
  const rows = asList(data, 'byModel', 'models').slice(0, 8);
  if (!rows.length) {
    return `<div class="card"><div class="card-head"><div class="card-title">模型调用明细</div></div><div class="card-body">${emptyBox(
      '暂无模型调用',
      '窗口内还没有模型调用记录。',
      'cpu'
    )}</div></div>`;
  }
  return `<div class="card">
    <div class="card-head"><div class="card-title">模型调用明细 <span class="sub">Top ${rows.length}</span></div></div>
    <div class="card-body" style="padding:0">
      <div class="table-wrap" style="border:0;border-radius:0;background:transparent">
        <table class="table studio-table">
          <thead><tr><th>模型</th><th class="num">调用</th><th class="num">Token</th><th class="num">成本</th><th class="num">错误率</th></tr></thead>
          <tbody>${rows
            .map((r) => {
              const providerId = r.providerId || r.provider || '';
              const modelId = r.modelId || r.model || '—';
              return `<tr>
                <td><div class="studio-cell-main"><span class="title mono" style="font-size:11.5px">${escapeHtml(modelId)}</span><span class="sub">${escapeHtml(providerId)}</span></div></td>
                <td class="num">${fmtNum(r.calls)}</td>
                <td class="num">${fmtTokens(r.tokens)}</td>
                <td class="num">${fmtMoney(r.costUsd)}</td>
                <td class="num" style="color:${num(r.errorRate) > 0.05 ? 'var(--red)' : 'var(--text-2)'}">${pct(r.errorRate)}</td>
              </tr>`;
            })
            .join('')}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

/* ---------------- Trace ---------------- */
async function loadTraces() {
  s.traces.loading = true;
  s.traces.error = null;
  renderTracesSection();
  try {
    const params = new URLSearchParams();
    params.set('limit', String(s.traces.limit));
    if (s.traces.status !== 'all') params.set('status', s.traces.status);
    const data = await api.get(`/api/traces?${params.toString()}`);
    if (disposed) return;
    s.traces.items = asList(data, 'items', 'traces');
    s.traces.loading = false;
    renderTracesSection();
  } catch (err) {
    if (disposed) return;
    s.traces.loading = false;
    s.traces.error = err.message || String(err);
    s.traces.items = [];
    renderTracesSection();
  }
}

function renderTracesSection() {
  const host = rootEl?.querySelector('#obs-traces');
  if (!host) return;
  let body = '';
  if (s.traces.loading) {
    body = `<div class="studio-loading" style="padding:36px 16px">${ui.spinner()}<span>正在加载链路 trace…</span></div>`;
  } else if (s.traces.error) {
    body = `<div class="empty" style="padding:30px 16px">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">Trace 加载失败</div>
      <div class="empty-desc">${escapeHtml(s.traces.error)}</div>
      <div class="empty-actions"><button class="btn soft sm" type="button" data-retry-traces="1">重试</button></div>
    </div>`;
  } else if (!s.traces.items.length) {
    body = `<div style="padding:8px 10px">${emptyBox(
      s.traces.status === 'error' ? '没有错误链路' : '暂无 trace 记录',
      s.traces.status === 'error' ? '当前筛选条件下没有失败或异常的链路，可以切回「全部状态」。' : '运行一次任务后，规划、工具调用、模型调用、审批等链路会记录在这里。',
      'activity'
    )}</div>`;
  } else {
    body = `<div class="table-wrap" style="border:0;border-radius:0;background:transparent">
      <table class="table studio-table">
        <thead><tr><th>类型</th><th style="width:26%">名称</th><th>状态</th><th>供应商 / 模型</th><th class="num">耗时</th><th>开始时间</th><th>Run</th></tr></thead>
        <tbody>${s.traces.items
          .map((t, index) => {
            const kind = t.kind || 'run';
            return `<tr class="studio-clickable" data-trace-index="${index}" title="查看链路瀑布流">
              <td><span class="trace-kind k-${escapeHtml(kind)}">${escapeHtml(KIND_LABELS[kind] || kind)}</span></td>
              <td><div class="studio-cell-main"><span class="title">${escapeHtml(t.name || t.id || '—')}</span><span class="sub mono">${escapeHtml(String(t.id || '').slice(0, 22))}</span></div></td>
              <td>${statusBadge(t.status)}</td>
              <td><span class="mono" style="font-size:11px">${escapeHtml(t.providerId || '—')}${t.modelId ? ` · ${escapeHtml(t.modelId)}` : ''}</span></td>
              <td class="num">${fmtMs(t.durationMs)}</td>
              <td class="studio-nowrap">${escapeHtml(fmtDate(t.startedAt))}</td>
              <td><span class="mono" style="font-size:10.5px">${escapeHtml(String(t.runId || '—').slice(0, 18))}</span></td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>`;
  }
  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">链路 Trace <span class="sub">点击任意行查看瀑布流详情</span></div>
      <div class="trace-filter">
        <select class="select sm" id="obs-trace-status" style="width:118px">
          <option value="all" ${s.traces.status === 'all' ? 'selected' : ''}>全部状态</option>
          <option value="error" ${s.traces.status === 'error' ? 'selected' : ''}>仅错误</option>
          <option value="ok" ${s.traces.status === 'ok' ? 'selected' : ''}>仅成功</option>
          <option value="pending" ${s.traces.status === 'pending' ? 'selected' : ''}>仅进行中</option>
        </select>
        <select class="select sm" id="obs-trace-limit" style="width:96px">
          ${[20, 50, 100].map((n) => `<option value="${n}" ${n === s.traces.limit ? 'selected' : ''}>最近 ${n}</option>`).join('')}
        </select>
        <button class="btn ghost sm" type="button" id="obs-trace-refresh">${icon('refresh')}刷新</button>
      </div>
    </div>
    <div class="card-body ${body.includes('table-wrap') ? 'tight' : ''}">${body}</div>`;

  host.querySelector('#obs-trace-status')?.addEventListener('change', (event) => {
    s.traces.status = event.target.value;
    loadTraces();
  });
  host.querySelector('#obs-trace-limit')?.addEventListener('change', (event) => {
    s.traces.limit = Number(event.target.value) || 50;
    loadTraces();
  });
  host.querySelector('#obs-trace-refresh')?.addEventListener('click', loadTraces);
  host.querySelector('[data-retry-traces]')?.addEventListener('click', loadTraces);
  host.querySelectorAll('[data-trace-index]').forEach((row) => {
    row.addEventListener('click', () => {
      const trace = s.traces.items[Number(row.getAttribute('data-trace-index'))];
      if (trace) openTraceDrawer(trace);
    });
  });
}

function openTraceDrawer(trace) {
  const body = document.createElement('div');
  body.innerHTML = `<div class="studio-loading" style="padding:40px 10px">${ui.spinner('lg')}<span>正在加载链路详情…</span></div>`;
  const handle = drawer({
    title: `Trace 详情 · ${trace.name || trace.id || ''}`,
    body,
    width: 760,
  });
  fillTraceDrawer(trace, handle.body);
}

async function fillTraceDrawer(trace, host) {
  try {
    let spans = [trace];
    if (trace.runId) {
      const data = await api.get(`/api/traces?runId=${encodeURIComponent(trace.runId)}&limit=200`);
      const siblings = asList(data, 'items', 'traces');
      if (siblings.length) spans = siblings;
    }
    if (disposed) return;
    host.innerHTML = traceDetailHtml(trace, spans);
  } catch (err) {
    host.innerHTML = `<div class="studio-notice danger">${icon('alert')}<div>链路详情加载失败：${escapeHtml(err.message)}</div></div>`;
  }
}

function traceDetailHtml(trace, spans) {
  const usageTotal = spans.reduce(
    (acc, t) => ({
      prompt: acc.prompt + num(t.usage?.promptTokens),
      completion: acc.completion + num(t.usage?.completionTokens),
      total: acc.total + num(t.usage?.totalTokens),
    }),
    { prompt: 0, completion: 0, total: 0 }
  );
  const costTotal = spans.reduce((n, t) => n + num(t.costUsd), 0);
  const rows = spans
    .map((span) => {
      const start = span.startedAt ? new Date(span.startedAt).getTime() : NaN;
      const end = span.endedAt ? new Date(span.endedAt).getTime() : NaN;
      let duration = num(span.durationMs);
      if (!duration && Number.isFinite(start) && Number.isFinite(end)) duration = Math.max(0, end - start);
      return { span, start: Number.isFinite(start) ? start : null, duration };
    })
    .sort((a, b) => {
      if (a.start == null && b.start == null) return 0;
      if (a.start == null) return 1;
      if (b.start == null) return -1;
      return a.start - b.start;
    });
  const starts = rows.map((r) => r.start).filter((x) => x != null);
  const minStart = starts.length ? Math.min(...starts) : 0;
  const maxEnd = rows.reduce((m, r) => Math.max(m, (r.start ?? minStart) + (r.duration || 0)), minStart + 1);
  const totalMs = Math.max(maxEnd - minStart, 1);
  const hasTiming = starts.length > 0;

  const waterfall = rows
    .map((row, index) => {
      const span = row.span;
      const kind = span.kind || 'run';
      const left = hasTiming ? ((row.start ?? minStart) - minStart) / totalMs : (index / Math.max(rows.length, 1)) * 100;
      const width = hasTiming
        ? Math.max(Math.min((row.duration / totalMs) * 100, 100 - left), 0.6)
        : 100 / Math.max(rows.length, 1) - 2;
      return `<div class="wf-row">
        <div class="wf-label">
          <span class="trace-kind k-${escapeHtml(kind)}">${escapeHtml(KIND_LABELS[kind] || kind)}</span>
          <span class="name" title="${escapeHtml(span.name || span.id || '')}">${escapeHtml(span.name || span.id || '—')}</span>
        </div>
        <div class="wf-track" title="${escapeHtml(`${span.name || ''} · ${fmtMs(row.duration)}`)}">
          <i class="k-${escapeHtml(kind)} ${span.status === 'error' ? 'err' : ''}" style="left:${left.toFixed(2)}%;width:${Math.max(width, 0.6).toFixed(2)}%"></i>
          ${span.status === 'error' ? '<span class="wf-err"></span>' : ''}
        </div>
        <div class="wf-dur">${fmtMs(row.duration)}</div>
      </div>`;
    })
    .join('');

  const spanDetails = rows
    .map((row) => {
      const span = row.span;
      const usage = span.usage || {};
      const meta = span.meta && Object.keys(span.meta).length ? JSON.stringify(span.meta, null, 2) : '';
      return `<details class="span-details">
        <summary>${statusBadge(span.status)} ${escapeHtml(span.name || span.id || '未命名')} · ${fmtMs(row.duration)}${span.error ? ' · 含错误' : ''}</summary>
        <div class="sd-body">
          <div class="studio-kv">
            <div class="studio-kv-row"><span class="k">类型 / 状态</span><span class="v">${escapeHtml(KIND_LABELS[span.kind] || span.kind || '—')} · ${escapeHtml(span.status || '—')}</span></div>
            <div class="studio-kv-row"><span class="k">供应商 / 模型</span><span class="v mono">${escapeHtml(span.providerId || '—')}${span.modelId ? ` · ${escapeHtml(span.modelId)}` : ''}</span></div>
            <div class="studio-kv-row"><span class="k">开始 / 结束</span><span class="v mono">${escapeHtml(fmtDate(span.startedAt))} → ${escapeHtml(fmtDate(span.endedAt))}</span></div>
            <div class="studio-kv-row"><span class="k">耗时</span><span class="v">${fmtMs(row.duration)}</span></div>
            <div class="studio-kv-row"><span class="k">Token（入 / 出 / 总）</span><span class="v mono">${fmtNum(usage.promptTokens)} / ${fmtNum(usage.completionTokens)} / ${fmtNum(usage.totalTokens)}</span></div>
            <div class="studio-kv-row"><span class="k">成本</span><span class="v mono">${fmtMoney(span.costUsd)}</span></div>
            ${span.runId ? `<div class="studio-kv-row"><span class="k">Run / Trace ID</span><span class="v mono">${escapeHtml(String(span.runId))} · ${escapeHtml(String(span.id || ''))}</span></div>` : ''}
          </div>
          ${span.error ? `<div class="studio-notice danger">${icon('alert')}<div>${escapeHtml(span.error)}</div></div>` : ''}
          ${meta ? `<div class="hint">meta / 输入输出预览</div><pre class="studio-json">${escapeHtml(meta.slice(0, 6000))}</pre>` : ''}
        </div>
      </details>`;
    })
    .join('');

  return `
    <div class="studio-kv mb-12">
      <div class="studio-kv-row"><span class="k">Run ID</span><span class="v mono">${escapeHtml(trace.runId || '—')}</span></div>
      <div class="studio-kv-row"><span class="k">链路跨度</span><span class="v">${spans.length} 个 span · 总耗时 ${fmtMs(totalMs)}</span></div>
      <div class="studio-kv-row"><span class="k">累计 Token / 成本</span><span class="v mono">${fmtTokens(usageTotal.total || usageTotal.prompt + usageTotal.completion)} · ${fmtMoney(costTotal)}</span></div>
    </div>
    <div class="section-title" style="margin-bottom:8px">${icon('layers', 'sm')}瀑布流 <span class="sub">规划 → 检索 → 模型 → 工具 → 审批 → 回答</span></div>
    <div class="wf">${waterfall || '<div class="hint">没有可展示的 span</div>'}</div>
    <div class="divider"></div>
    <div class="section-title" style="margin-bottom:8px">${icon('file', 'sm')}Span 明细 <span class="sub">展开查看输入输出预览与错误</span></div>
    <div class="col gap-sm">${spanDetails || '<div class="hint">没有 span 明细</div>'}</div>`;
}

/* ---------------- 审计 ---------------- */
async function loadAudit() {
  s.audit.loading = true;
  s.audit.error = null;
  renderAuditSection();
  try {
    const params = new URLSearchParams();
    params.set('limit', String(s.audit.limit));
    if (s.audit.risk) params.set('risk', s.audit.risk);
    const data = await api.get(`/api/audit?${params.toString()}`);
    if (disposed) return;
    s.audit.items = asList(data, 'items', 'audit');
    s.audit.chain = data?.chain || null;
    s.audit.loading = false;
    renderAuditSection();
  } catch (err) {
    if (disposed) return;
    s.audit.loading = false;
    s.audit.error = err.message || String(err);
    s.audit.items = [];
    renderAuditSection();
  }
}

function renderAuditSection() {
  const host = rootEl?.querySelector('#obs-audit');
  if (!host) return;
  const chain = s.audit.chain;
  let chainHtml = '';
  if (s.audit.loading) {
    chainHtml = `<div class="audit-chain"><span class="spinner"></span><div class="ac-main"><div class="ac-title">正在校验审计哈希链…</div><div class="ac-sub">prevHash + sha256 逐条校验</div></div></div>`;
  } else if (s.audit.error) {
    chainHtml = `<div class="audit-chain err"><div class="ac-icon">${icon('alert')}</div><div class="ac-main"><div class="ac-title">审计数据加载失败</div><div class="ac-sub">${escapeHtml(s.audit.error)}</div></div><button class="btn ghost sm" type="button" data-retry-audit="1">重试</button></div>`;
  } else if (chain) {
    const ok = chain.ok !== false;
    chainHtml = `<div class="audit-chain ${ok ? 'ok' : 'err'}">
      <div class="ac-icon">${icon(ok ? 'shield' : 'alert')}</div>
      <div class="ac-main">
        <div class="ac-title">${ok ? '审计哈希链完整' : '审计哈希链校验失败'} · ${fmtNum(chain.count)} 条记录</div>
        <div class="ac-sub">${ok ? `链头哈希 ${escapeHtml(String(chain.headHash || 'GENESIS').slice(0, 32))}…` : `断点：${escapeHtml(String(chain.brokenAt || '—'))} · ${escapeHtml(chain.reason || '未知原因')}`}</div>
      </div>
      <button class="btn soft sm" type="button" id="obs-audit-export">${icon('download')}导出 JSONL</button>
    </div>`;
  } else {
    chainHtml = `<div class="audit-chain"><div class="ac-icon">${icon('shield')}</div><div class="ac-main"><div class="ac-title">未获取到校验状态</div><div class="ac-sub">后端 /api/audit 未返回 chain 字段</div></div><button class="btn ghost sm" type="button" data-retry-audit="1">重试</button></div>`;
  }

  let listHtml = '';
  if (s.audit.loading) {
    listHtml = `<div class="studio-loading" style="padding:26px">${ui.spinner()}<span>加载审计日志…</span></div>`;
  } else if (!s.audit.error && !s.audit.items.length) {
    listHtml = emptyBox('暂无审计记录', '高风险工具调用、审批决策与写操作会记录为防篡改审计日志。', 'shield');
  } else if (!s.audit.error) {
    listHtml = `<div class="table-wrap" style="border:0;border-radius:0;background:transparent">
      <table class="table studio-table">
        <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th><th>风险</th><th style="width:34%">详情</th></tr></thead>
        <tbody>${s.audit.items
          .map(
            (a) => `<tr>
              <td class="studio-nowrap">${escapeHtml(fmtDate(a.createdAt))}</td>
              <td>${escapeHtml(a.actor || '—')}</td>
              <td><span class="mono" style="font-size:11px">${escapeHtml(a.action || '—')}</span></td>
              <td class="mono" style="font-size:11px">${escapeHtml(String(a.target || '—').slice(0, 32))}</td>
              <td>${riskBadge(a.risk)}</td>
              <td style="font-size:11.5px">${escapeHtml(String(a.detail || '').slice(0, 96))}${String(a.detail || '').length > 96 ? '…' : ''}</td>
            </tr>`
          )
          .join('')}</tbody>
      </table>
    </div>`;
  }

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">审计与合规 <span class="sub">哈希链防篡改 · JSONL 可导出</span></div>
      <div class="trace-filter">
        <select class="select sm" id="obs-audit-risk" style="width:110px">
          <option value="" ${s.audit.risk === '' ? 'selected' : ''}>全部风险</option>
          <option value="low" ${s.audit.risk === 'low' ? 'selected' : ''}>低风险</option>
          <option value="medium" ${s.audit.risk === 'medium' ? 'selected' : ''}>中风险</option>
          <option value="high" ${s.audit.risk === 'high' ? 'selected' : ''}>高风险</option>
        </select>
        <button class="btn ghost sm" type="button" id="obs-audit-refresh">${icon('refresh')}刷新</button>
      </div>
    </div>
    <div class="card-body">
      ${chainHtml}
      <div class="mt-12">${listHtml}</div>
    </div>`;

  host.querySelector('#obs-audit-risk')?.addEventListener('change', (event) => {
    s.audit.risk = event.target.value;
    loadAudit();
  });
  host.querySelector('#obs-audit-refresh')?.addEventListener('click', loadAudit);
  host.querySelector('[data-retry-audit]')?.addEventListener('click', loadAudit);
  host.querySelector('#obs-audit-export')?.addEventListener('click', exportAudit);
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

/* ---------------- 外壳 ---------------- */
function renderShell() {
  if (!rootEl) return;
  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">可观测性</div>
        <div class="page-sub">运行、模型调用、工具调用与审批全链路数据；指标来自真实记录聚合，审计日志使用 prevHash + sha256 哈希链防篡改。</div>
      </div>
      <div class="page-actions">
        <button class="btn ghost" id="obs-refresh-all" type="button">${icon('refresh')}全部刷新</button>
      </div>
    </div>

    <section class="section" id="obs-metrics"></section>
    <section class="section"><div class="card" id="obs-traces"></div></section>
    <section class="section"><div class="card" id="obs-audit"></div></section>
  </div>`;
  rootEl.querySelector('#obs-refresh-all')?.addEventListener('click', () => {
    loadMetrics();
    loadTraces();
    loadAudit();
    toast('正在刷新可观测数据', 'info', { timeout: 1200 });
  });
}

/* ---------------- 入口 ---------------- */
export async function mount(root, ctx) {
  rootEl = root;
  ctxRef = ctx || null;
  disposed = false;
  ensureCss(CSS);
  s.window = '24h';
  s.metrics = { loading: true, error: null, data: null, citation: null };
  s.traces = { loading: true, error: null, items: [], status: 'all', limit: 50 };
  s.audit = { loading: true, error: null, items: [], chain: null, risk: '', limit: 50 };
  renderShell();
  await Promise.all([loadMetrics(), loadTraces(), loadAudit()]);
  return () => {
    disposed = true;
    rootEl = null;
    ctxRef = null;
  };
}
