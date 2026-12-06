/**
 * generative-ui.js — 生成式 UI 渲染器（T3）
 *
 * 职责：把模型输出中的 ```ui 代码块（JSON Spec）解析为安全的 DOM 结构。
 * 支持：markdown / metrics / table / chart(bar,line,donut) / cards / form / timeline / actions / code。
 *
 * 安全约束：所有模型输出一律走 textContent 或 core.md()（其内部已转义），
 * 绝不把模型原始 HTML 交给 innerHTML。
 *
 * 对外 API：
 *   extractUi(text) -> { text, specs }        // 从回复中抽取并移除 ```ui 代码块
 *   render(spec, { onAction }) -> HTMLElement // 渲染单个 spec，onAction(message) 继续对话
 */
import { el, escapeHtml, md, icon, ensureCss } from './core.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#8b7bff', '#45e3c4', '#5aa9ff', '#ff7ac2', '#f4b860', '#41d99e'];
const MAX_BLOCKS = 8;
const MAX_TABLE_ROWS = 40;

/* ================= 基础工具 ================= */

function str(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function prettyNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return str(value);
  if (Number.isInteger(n)) return n.toLocaleString('zh-CN');
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    node.setAttribute(key, String(value));
  }
  return node;
}

function normalizeSeries(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const values = (Array.isArray(item.values) ? item.values : []).map((v) => num(v, 0));
      return { name: str(item.name || item.label || '系列'), values };
    })
    .filter((item) => item && item.values.length);
}

function normalizeLabels(raw, count) {
  const labels = Array.isArray(raw) ? raw.map((v) => str(v)) : [];
  while (labels.length < count) labels.push(String(labels.length + 1));
  return labels;
}

function blockShell(kind, block, ...children) {
  const wrap = el('div', { class: `gui-block gui-block-${kind}` });
  const title = str(block?.title);
  if (title) wrap.appendChild(el('div', { class: 'gui-block-title' }, el('span', { class: 'gui-block-title-text', text: title })));
  for (const child of children) if (child) wrap.appendChild(child);
  return wrap;
}

function copyButton(text) {
  const btn = el('button', { class: 'btn ghost sm', type: 'button', 'data-gui-copy': text, text: '复制' });
  return btn;
}

function actionMessage(item) {
  const payload = item && typeof item.payload === 'object' && item.payload ? item.payload : {};
  if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim();
  if (typeof item.message === 'string' && item.message.trim()) return item.message.trim();
  if (typeof item.label === 'string' && item.label.trim()) return item.label.trim();
  return '';
}

function safeActionStyle(style) {
  if (style === 'primary' || style === 'danger' || style === 'ghost') return style;
  return 'ghost';
}

/* ================= Spec 规范化 ================= */

export function normalizeSpec(raw) {
  if (Array.isArray(raw)) {
    return { version: 1, title: '', blocks: raw.filter((b) => b && typeof b === 'object') };
  }
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.blocks)) {
      return {
        version: num(raw.version, 1),
        title: str(raw.title),
        blocks: raw.blocks.filter((b) => b && typeof b === 'object' && typeof b.type === 'string'),
      };
    }
    if (typeof raw.type === 'string') {
      return { version: 1, title: str(raw.title), blocks: [raw] };
    }
  }
  return { version: 1, title: '', blocks: [] };
}

/* ================= 抽取：```ui JSON 代码块 ================= */

/**
 * 从 Markdown 文本中抽取 ```ui JSON 代码块。
 * @param {string} text 模型回复
 * @returns {{text:string, specs:object[]}} 去除 ui 块后的正文 + 规范化 spec 列表
 */
export function extractUi(text) {
  const source = String(text ?? '');
  const specs = [];
  let cleaned = source.replace(/```ui[ \t]*\r?\n([\s\S]*?)```/g, (_match, body) => {
    const raw = String(body || '').trim();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw);
      const spec = normalizeSpec(parsed);
      if (spec.blocks.length) specs.push(spec);
    } catch {
      /* 非法 JSON：直接丢弃该代码块，不渲染、不报错 */
    }
    return '';
  });
  // 容错：未闭合的 ```ui 围栏（流式过程中）一并移除
  cleaned = cleaned.replace(/```ui\b[\s\S]*$/g, '');
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, specs };
}

/* ================= 渲染入口 ================= */

/**
 * 渲染生成式 UI。
 * @param {object|string} spec JSON 对象或 JSON 字符串
 * @param {{onAction?: (message:string)=>void}} options
 * @returns {HTMLElement}
 */
export function render(spec, { onAction } = {}) {
  ensureCss('/css/console.css');
  const root = el('div', { class: 'gui' });
  let normalized;
  try {
    normalized = typeof spec === 'string' ? normalizeSpec(JSON.parse(spec)) : normalizeSpec(spec);
  } catch {
    return root;
  }
  if (!normalized.blocks.length) return root;

  if (normalized.title) {
    root.appendChild(
      el('div', { class: 'gui-title' }, el('span', { class: 'gui-title-ic', html: icon('layers') }), el('span', { class: 'gui-title-text', text: normalized.title }))
    );
  }

  const ask = (message) => {
    if (!message) return;
    try {
      onAction?.(String(message));
    } catch (err) {
      console.error('[generative-ui] onAction 失败', err);
    }
  };

  for (const block of normalized.blocks.slice(0, MAX_BLOCKS)) {
    const node = renderBlock(block, ask);
    if (node) root.appendChild(node);
  }
  // 事件委托：代码复制 / 表单 / 动作均为按钮自己的监听器，此处仅兜底代码复制
  root.addEventListener('click', async (event) => {
    const btn = event.target.closest?.('[data-gui-copy]');
    if (!btn) return;
    event.preventDefault();
    try {
      await navigator.clipboard.writeText(btn.getAttribute('data-gui-copy') || '');
      btn.textContent = '已复制';
      setTimeout(() => {
        btn.textContent = '复制';
      }, 1400);
    } catch {
      btn.textContent = '复制失败';
      setTimeout(() => {
        btn.textContent = '复制';
      }, 1400);
    }
  });
  return root;
}

function renderBlock(block, ask) {
  const type = str(block.type).toLowerCase();
  switch (type) {
    case 'markdown':
      return renderMarkdown(block);
    case 'metrics':
      return renderMetrics(block);
    case 'table':
      return renderTable(block);
    case 'chart':
      return renderChart(block);
    case 'cards':
      return renderCards(block, ask);
    case 'form':
      return renderForm(block, ask);
    case 'timeline':
      return renderTimeline(block);
    case 'actions':
      return renderActions(block, ask);
    case 'code':
      return renderCode(block);
    default:
      return null; // 未知类型忽略
  }
}

/* ================= 各类型渲染 ================= */

function renderMarkdown(block) {
  const text = str(block.text || block.markdown || '');
  if (!text.trim()) return null;
  return blockShell('markdown', block, el('div', { class: 'md gui-md', html: md(text) }));
}

function renderMetrics(block) {
  const items = Array.isArray(block.items) ? block.items.filter((i) => i && typeof i === 'object') : [];
  if (!items.length) return null;
  const grid = el('div', { class: 'gui-metrics' });
  for (const item of items) {
    const tone = ['ok', 'warn', 'err', 'neutral'].includes(item.tone) ? item.tone : 'neutral';
    const card = el('div', { class: `gui-metric tone-${tone}` });
    card.appendChild(el('div', { class: 'gui-metric-label', text: str(item.label || '指标') }));
    card.appendChild(el('div', { class: 'gui-metric-value', text: str(item.value ?? '—') }));
    if (item.delta !== undefined && item.delta !== null && str(item.delta)) {
      card.appendChild(el('div', { class: `gui-metric-delta ${tone}` }, icon(tone === 'err' ? 'chevron-down' : tone === 'ok' ? 'chevron-right' : 'activity'), el('span', { text: str(item.delta) })));
    }
    grid.appendChild(card);
  }
  return blockShell('metrics', block, grid);
}

function renderTable(block) {
  const rawColumns = Array.isArray(block.columns) ? block.columns : [];
  const columns = rawColumns
    .map((col, index) => {
      if (typeof col === 'string') return { key: col, label: col, align: 'left', index };
      if (col && typeof col === 'object') return { key: str(col.key ?? col.field ?? col.label ?? index), label: str(col.label ?? col.key ?? '列'), align: ['left', 'right', 'center'].includes(col.align) ? col.align : 'left', index };
      return null;
    })
    .filter(Boolean);
  const rows = Array.isArray(block.rows) ? block.rows : [];
  if (!columns.length || !rows.length) return null;

  const wrap = el('div', { class: 'table-wrap gui-table' });
  const table = el('table', { class: 'table' });
  const thead = el('thead');
  const headRow = el('tr');
  for (const col of columns) headRow.appendChild(el('th', { class: col.align === 'right' ? 'num' : '', text: col.label }));
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const row of rows.slice(0, MAX_TABLE_ROWS)) {
    const tr = el('tr');
    for (const col of columns) {
      let value;
      if (Array.isArray(row)) value = row[col.index];
      else value = row?.[col.key];
      if (value === null || value === undefined) value = '';
      else if (typeof value === 'object') value = str(value);
      else value = String(value);
      const td = el('td', { class: col.align === 'right' ? 'num' : '', text: value });
      if (col.align === 'center') td.style.textAlign = 'center';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  if (rows.length > MAX_TABLE_ROWS) {
    wrap.appendChild(el('div', { class: 'gui-table-more', text: `仅显示前 ${MAX_TABLE_ROWS} 行，共 ${rows.length} 行` }));
  }
  return blockShell('table', block, wrap);
}

function renderChart(block) {
  const chartType = ['bar', 'line', 'donut'].includes(block.chartType) ? block.chartType : 'bar';
  const series = normalizeSeries(block.series);
  if (!series.length) return null;
  const maxLen = Math.max(...series.map((s) => s.values.length));
  const labels = normalizeLabels(block.labels, maxLen);
  const chartWrap = el('div', { class: `gui-chart gui-chart-${chartType}` });
  let svgNode = null;
  if (chartType === 'line') svgNode = lineChartSvg(labels, series);
  else if (chartType === 'donut') svgNode = donutChartSvg(labels, series);
  else svgNode = null;
  if (chartType === 'bar') {
    chartWrap.appendChild(barChartDom(labels, series));
  } else if (svgNode) {
    chartWrap.appendChild(svgNode);
  } else {
    return null;
  }
  chartWrap.appendChild(renderLegend(labels, series, chartType));
  return blockShell('chart', block, chartWrap);
}

function barChartDom(labels, series) {
  const all = series.flatMap((s) => s.values);
  const max = Math.max(...all, 1);
  const min = Math.min(...all, 0);
  const range = max - min || 1;
  const chart = el('div', { class: 'gui-bars' });
  labels.forEach((label, index) => {
    const group = el('div', { class: 'gui-bar-group' });
    const bars = el('div', { class: 'gui-bar-bars' });
    series.forEach((s, si) => {
      const value = num(s.values[index], 0);
      const pct = Math.max(2, ((value - min) / range) * 100);
      const bar = el('div', {
        class: 'gui-bar',
        title: `${s.name} · ${label}：${prettyNumber(value)}`,
      });
      bar.style.height = `${pct}%`;
      bar.style.background = PALETTE[si % PALETTE.length];
      bars.appendChild(bar);
    });
    group.appendChild(bars);
    group.appendChild(el('div', { class: 'gui-bar-label', text: label }));
    chart.appendChild(group);
  });
  return chart;
}

function lineChartSvg(labels, series) {
  const width = 640;
  const height = 200;
  const pad = { left: 38, right: 14, top: 14, bottom: 26 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const all = series.flatMap((s) => s.values);
  let max = Math.max(...all, 0);
  const minRaw = Math.min(...all, 0);
  let min = minRaw > 0 ? 0 : minRaw;
  if (max === min) max = min + 1;
  const x = (i) => pad.left + (labels.length <= 1 ? innerW / 2 : (i / (labels.length - 1)) * innerW);
  const y = (v) => pad.top + innerH - ((v - min) / (max - min)) * innerH;

  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'gui-line-svg', role: 'img' });
  // 网格 + Y 轴刻度
  for (let i = 0; i <= 4; i++) {
    const value = min + ((max - min) * i) / 4;
    const gy = y(value);
    svg.appendChild(svgEl('line', { x1: pad.left, y1: gy, x2: width - pad.right, y2: gy, stroke: 'rgba(255,255,255,0.07)', 'stroke-width': 1 }));
    const label = svgEl('text', { x: pad.left - 7, y: gy + 3.5, 'text-anchor': 'end', 'font-size': 10, fill: '#6d7590' });
    label.textContent = prettyNumber(Math.round(value * 100) / 100);
    svg.appendChild(label);
  }
  // X 轴标签（最多 8 个，均匀抽样）
  const step = Math.max(1, Math.ceil(labels.length / 8));
  labels.forEach((label, i) => {
    if (i % step !== 0 && i !== labels.length - 1) return;
    const text = svgEl('text', { x: x(i), y: height - 8, 'text-anchor': 'middle', 'font-size': 10, fill: '#6d7590' });
    text.textContent = str(label).slice(0, 12);
    svg.appendChild(text);
  });
  // 折线
  series.forEach((s, si) => {
    const color = PALETTE[si % PALETTE.length];
    const points = s.values.map((v, i) => `${x(i).toFixed(2)},${y(num(v, 0)).toFixed(2)}`).join(' ');
    svg.appendChild(svgEl('polyline', { points, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const area = `${pad.left.toFixed(2)},${(pad.top + innerH).toFixed(2)} ${points} ${x(s.values.length - 1).toFixed(2)},${(pad.top + innerH).toFixed(2)}`;
    const gradientId = `gui-grad-${Math.random().toString(36).slice(2, 8)}`;
    const defs = svgEl('defs');
    const gradient = svgEl('linearGradient', { id: gradientId, x1: 0, y1: 0, x2: 0, y2: 1 });
    gradient.appendChild(svgEl('stop', { offset: '0', 'stop-color': color, 'stop-opacity': 0.26 }));
    gradient.appendChild(svgEl('stop', { offset: '1', 'stop-color': color, 'stop-opacity': 0 }));
    defs.appendChild(gradient);
    svg.appendChild(defs);
    svg.appendChild(svgEl('polygon', { points: area, fill: `url(#${gradientId})`, stroke: 'none' }));
    s.values.forEach((v, i) => {
      const circle = svgEl('circle', { cx: x(i), cy: y(num(v, 0)), r: 2.6, fill: color, stroke: '#0d1119', 'stroke-width': 1 });
      const tip = svgEl('title');
      tip.textContent = `${s.name} · ${labels[i] ?? i + 1}：${prettyNumber(num(v, 0))}`;
      circle.appendChild(tip);
      svg.appendChild(circle);
    });
  });
  return svg;
}

function donutChartSvg(labels, series) {
  const primary = series[0];
  const values = primary.values.map((v) => Math.max(0, num(v, 0)));
  const total = values.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return null;
  const size = 200;
  const radius = 66;
  const stroke = 24;
  const circumference = 2 * Math.PI * radius;
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, class: 'gui-donut-svg', role: 'img' });
  svg.appendChild(svgEl('circle', { cx: size / 2, cy: size / 2, r: radius, fill: 'none', stroke: 'rgba(255,255,255,0.07)', 'stroke-width': stroke }));
  let offset = 0;
  values.forEach((value, index) => {
    const fraction = value / total;
    const dash = circumference * fraction;
    const circle = svgEl('circle', {
      cx: size / 2,
      cy: size / 2,
      r: radius,
      fill: 'none',
      stroke: PALETTE[index % PALETTE.length],
      'stroke-width': stroke,
      'stroke-dasharray': `${Math.max(dash - 2, 0.5).toFixed(2)} ${(circumference - Math.max(dash - 2, 0.5)).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      transform: `rotate(-90 ${size / 2} ${size / 2})`,
      'stroke-linecap': 'butt',
    });
    const tip = svgEl('title');
    tip.textContent = `${labels[index] ?? index + 1}：${prettyNumber(value)}`;
    circle.appendChild(tip);
    svg.appendChild(circle);
    offset += dash;
  });
  const centerValue = svgEl('text', { x: size / 2, y: size / 2 - 2, 'text-anchor': 'middle', 'font-size': 22, 'font-weight': 700, fill: '#e8ebf5' });
  centerValue.textContent = prettyNumber(total);
  svg.appendChild(centerValue);
  const centerLabel = svgEl('text', { x: size / 2, y: size / 2 + 16, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#8b93a9' });
  centerLabel.textContent = str(series[0].name || '合计');
  svg.appendChild(centerLabel);
  return svg;
}

function renderLegend(labels, series, chartType) {
  const legend = el('div', { class: 'gui-legend' });
  if (chartType === 'donut') {
    const primary = series[0];
    const values = primary.values.map((v) => Math.max(0, num(v, 0)));
    const total = values.reduce((sum, v) => sum + v, 0) || 1;
    labels.forEach((label, index) => {
      const item = el('div', { class: 'gui-legend-item' });
      const swatch = el('span', { class: 'gui-swatch' });
      swatch.style.background = PALETTE[index % PALETTE.length];
      item.appendChild(swatch);
      item.appendChild(el('span', { class: 'gui-legend-label', text: label }));
      item.appendChild(el('span', { class: 'gui-legend-value', text: `${prettyNumber(values[index] || 0)} · ${((values[index] || 0) / total * 100).toFixed(0)}%` }));
      legend.appendChild(item);
    });
    return legend;
  }
  series.forEach((s, si) => {
    const item = el('div', { class: 'gui-legend-item' });
    const swatch = el('span', { class: 'gui-swatch' });
    swatch.style.background = PALETTE[si % PALETTE.length];
    item.appendChild(swatch);
    item.appendChild(el('span', { class: 'gui-legend-label', text: s.name }));
    legend.appendChild(item);
  });
  return legend;
}

function renderCards(block, ask) {
  const items = Array.isArray(block.items) ? block.items.filter((i) => i && typeof i === 'object') : [];
  if (!items.length) return null;
  const grid = el('div', { class: 'gui-cards' });
  for (const item of items) {
    const card = el('div', { class: 'gui-card' });
    const head = el('div', { class: 'gui-card-head' });
    head.appendChild(el('div', { class: 'gui-card-title', text: str(item.title || '卡片') }));
    if (str(item.badge)) head.appendChild(el('span', { class: 'tag gui-card-badge', text: str(item.badge) }));
    card.appendChild(head);
    if (str(item.subtitle)) card.appendChild(el('div', { class: 'gui-card-sub', text: str(item.subtitle) }));
    if (str(item.body)) card.appendChild(el('div', { class: 'md gui-card-body', html: md(str(item.body)) }));
    const actions = Array.isArray(item.actions) ? item.actions.filter((a) => a && typeof a === 'object') : [];
    if (actions.length) {
      const row = el('div', { class: 'gui-card-actions' });
      for (const action of actions) {
        const label = str(action.label || action.text || '继续');
        const btn = el('button', { class: `btn sm ${safeActionStyle(action.style)}`, type: 'button', text: label });
        btn.addEventListener('click', () => {
          if (str(action.action) === 'open' && action.payload && /^https?:\/\//i.test(str(action.payload.url))) {
            window.open(str(action.payload.url), '_blank', 'noopener,noreferrer');
            return;
          }
          ask(actionMessage(action));
        });
        row.appendChild(btn);
      }
      card.appendChild(row);
    }
    grid.appendChild(card);
  }
  return blockShell('cards', block, grid);
}

function renderForm(block, ask) {
  const fields = Array.isArray(block.fields) ? block.fields.filter((f) => f && typeof f === 'object') : [];
  if (!fields.length) return null;
  const title = str(block.title || '需要你补充信息');
  const form = el('form', { class: 'gui-form', autocomplete: 'off' });
  const grid = el('div', { class: 'form-grid gui-form-grid' });

  const controls = [];
  fields.forEach((fieldDef, index) => {
    const key = str(fieldDef.key || fieldDef.name || `field_${index + 1}`);
    const labelText = str(fieldDef.label || key);
    const type = ['text', 'textarea', 'select', 'number', 'date', 'checkbox'].includes(fieldDef.type) ? fieldDef.type : 'text';
    const field = el('div', { class: `field gui-form-field ${type === 'textarea' ? 'span-2' : ''}` });
    const label = el('label', { class: 'label', for: `gui-form-${key}` }, el('span', { text: labelText }));
    if (fieldDef.required) label.appendChild(el('span', { class: 'req', text: '*' }));
    field.appendChild(label);
    let control;
    if (type === 'textarea') {
      control = el('textarea', { class: 'textarea', id: `gui-form-${key}`, rows: 2, placeholder: str(fieldDef.placeholder) });
    } else if (type === 'select') {
      control = el('select', { class: 'select', id: `gui-form-${key}` });
      const options = Array.isArray(fieldDef.options) ? fieldDef.options : [];
      if (!fieldDef.required) control.appendChild(el('option', { value: '', text: str(fieldDef.placeholder || '请选择') }));
      for (const option of options) {
        const value = typeof option === 'object' && option ? str(option.value ?? option.label) : str(option);
        const labelValue = typeof option === 'object' && option ? str(option.label ?? option.value) : str(option);
        control.appendChild(el('option', { value, text: labelValue }));
      }
    } else if (type === 'checkbox') {
      const checkbox = el('label', { class: 'checkbox' });
      control = el('input', { type: 'checkbox', id: `gui-form-${key}` });
      checkbox.appendChild(control);
      checkbox.appendChild(el('span', { text: str(fieldDef.placeholder || '勾选') }));
      field.appendChild(checkbox);
      controls.push({ key, label: labelText, required: Boolean(fieldDef.required), get value() { return control.checked ? '是' : '否'; }, get checked() { return control.checked; }, control });
      if (str(fieldDef.help)) field.appendChild(el('div', { class: 'hint', text: str(fieldDef.help) }));
      grid.appendChild(field);
      return;
    } else {
      const inputType = type === 'number' ? 'number' : type === 'date' ? 'date' : 'text';
      control = el('input', { class: 'input', type: inputType, id: `gui-form-${key}`, placeholder: str(fieldDef.placeholder) });
    }
    control.name = key;
    field.appendChild(control);
    if (str(fieldDef.help)) field.appendChild(el('div', { class: 'hint', text: str(fieldDef.help) }));
    grid.appendChild(field);
    controls.push({ key, label: labelText, required: Boolean(fieldDef.required), control, type });
  });

  form.appendChild(grid);
  const foot = el('div', { class: 'gui-form-foot' });
  const submit = el('button', { class: 'btn primary sm', type: 'submit', text: str(block.submitLabel || '提交') });
  const hint = el('span', { class: 'gui-form-hint' });
  foot.appendChild(submit);
  foot.appendChild(hint);
  form.appendChild(foot);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const lines = [`我提交了表单「${title}」：`];
    for (const item of controls) {
      if (item.type === 'checkbox') {
        lines.push(`- ${item.label}：${item.checked ? '是' : '否'}`);
        continue;
      }
      const value = String(item.control?.value ?? '').trim();
      if (!value) {
        if (item.required) {
          hint.textContent = `请填写「${item.label}」`;
          hint.className = 'gui-form-hint err';
          item.control?.focus?.();
          return;
        }
        continue;
      }
      lines.push(`- ${item.label}：${value}`);
    }
    if (lines.length === 1) {
      hint.textContent = '请至少填写一项内容';
      hint.className = 'gui-form-hint err';
      return;
    }
    hint.textContent = '已提交，正在继续对话…';
    hint.className = 'gui-form-hint ok';
    submit.disabled = true;
    ask(lines.join('\n'));
  });

  return blockShell('form', { ...block, title: '' }, el('div', { class: 'gui-form-title', text: title }), form);
}

function renderTimeline(block) {
  const items = Array.isArray(block.items) ? block.items.filter((i) => i && typeof i === 'object') : [];
  if (!items.length) return null;
  const timeline = el('div', { class: 'timeline gui-timeline' });
  for (const item of items) {
    const tone = ['ok', 'warn', 'err', 'info'].includes(item.tone) ? item.tone : 'info';
    const row = el('div', { class: 'timeline-item' });
    row.appendChild(el('span', { class: `timeline-dot ${tone}` }));
    const title = el('div', { class: 'timeline-title' });
    title.appendChild(el('span', { text: str(item.title || '事件') }));
    if (str(item.time)) title.appendChild(el('span', { class: 'tag', text: str(item.time) }));
    row.appendChild(title);
    if (str(item.detail)) row.appendChild(el('div', { class: 'timeline-detail', text: str(item.detail) }));
    timeline.appendChild(row);
  }
  return blockShell('timeline', block, timeline);
}

function renderActions(block, ask) {
  const items = Array.isArray(block.items) ? block.items.filter((i) => i && typeof i === 'object') : [];
  if (!items.length) return null;
  const row = el('div', { class: 'gui-actions' });
  for (const item of items) {
    const label = str(item.label || item.text || '继续');
    const btn = el('button', { class: `btn ${safeActionStyle(item.style)}`, type: 'button' });
    btn.appendChild(el('span', { html: icon(str(item.action) === 'open' ? 'external' : 'arrow-right') }));
    btn.appendChild(el('span', { text: label }));
    btn.addEventListener('click', () => {
      if (str(item.action) === 'open' && item.payload && /^https?:\/\//i.test(str(item.payload.url))) {
        window.open(str(item.payload.url), '_blank', 'noopener,noreferrer');
        return;
      }
      btn.disabled = true;
      setTimeout(() => {
        btn.disabled = false;
      }, 1600);
      ask(actionMessage(item));
    });
    row.appendChild(btn);
  }
  return blockShell('actions', block, row);
}

function renderCode(block) {
  const text = str(block.text || block.code || '');
  if (!text.trim()) return null;
  const language = str(block.language || 'code');
  const box = el('div', { class: 'codeblock gui-code' });
  const head = el('div', { class: 'codeblock-head' });
  head.appendChild(el('span', { text: language }));
  head.appendChild(copyButton(text));
  box.appendChild(head);
  const pre = el('pre');
  const code = el('code', { text });
  pre.appendChild(code);
  box.appendChild(pre);
  return blockShell('code', block, box);
}

/* 便于测试与外部扩展的关键函数（非契约必需，但保持稳定命名） */
export const __internals = { escapeHtml, str, prettyNumber };
