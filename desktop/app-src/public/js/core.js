/**
 * core.js — 前端共享工具库（Lead 维护）
 * 全局状态 / API / 路由 / Markdown / 组件 / 弹层 / SSE / 格式化
 */

/* ================= 全局状态 ================= */
export const state = {
  health: null,
  system: null,
  settings: null,
  models: null,
  profile: 'balanced',
  page: 'console',
  bootError: null,
};

export function setState(patch) {
  Object.assign(state, patch || {});
}

/* ================= 转义 / DOM ================= */
export function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value);
    else node.setAttribute(key, value);
  }
  const append = (child) => {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) return child.forEach(append);
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  };
  append(children);
  return node;
}

export function icon(name, cls = '') {
  return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${escapeHtml(name)}"></use></svg>`;
}

/** 替换 DOM 中的 data-icon 占位符 */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((node) => {
    const name = node.getAttribute('data-icon');
    if (!node.querySelector('svg')) node.innerHTML = icon(name);
  });
}

/* ================= API ================= */
export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function request(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    throw new ApiError(`网络请求失败：${err.message}`, 0, null);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `请求失败（HTTP ${res.status}）`, res.status, data);
  }
  return data;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body),
  patch: (path, body) => request('PATCH', path, body),
  del: (path) => request('DELETE', path),
  raw: request,
};

/* ================= 路由 ================= */
export function navigate(target) {
  let hash = String(target || 'console');
  if (!hash.startsWith('#')) hash = '#/' + hash.replace(/^\/+/, '');
  if (location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = hash;
  }
}

/** 页面内跳转并携带查询参数，如 navigate('console?goal=xxx') */
export function navigateWith(query) {
  const [page, params] = String(query).split('?');
  navigate(page + (params ? '?' + params : ''));
}

/* ================= 格式化 ================= */
const pad = (n) => String(n).padStart(2, '0');
export const fmt = {
  num(value, digits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
  },
  money(usd) {
    const n = Number(usd);
    if (!Number.isFinite(n)) return '$—';
    if (n === 0) return '$0';
    if (n < 0.01) return '$' + n.toFixed(4);
    if (n < 1) return '$' + n.toFixed(3);
    return '$' + n.toFixed(2);
  },
  tokens(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
    return String(v);
  },
  ms(ms) {
    const v = Number(ms) || 0;
    if (v >= 60000) return (v / 60000).toFixed(1) + 'min';
    if (v >= 1000) return (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 's';
    return Math.round(v) + 'ms';
  },
  duration(sec) {
    const v = Number(sec) || 0;
    if (v < 60) return Math.round(v) + ' 秒';
    if (v < 3600) return Math.floor(v / 60) + ' 分 ' + Math.round(v % 60) + ' 秒';
    return Math.floor(v / 3600) + ' 小时 ' + Math.floor((v % 3600) / 60) + ' 分';
  },
  percent(value, digits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return (n * 100).toFixed(digits) + '%';
  },
  bytes(n) {
    const v = Number(n) || 0;
    if (v > 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
    if (v > 1024) return (v / 1024).toFixed(1) + ' KB';
    return v + ' B';
  },
  timeAgo(input) {
    if (!input) return '—';
    const t = new Date(input).getTime();
    if (!Number.isFinite(t)) return '—';
    const diff = Date.now() - t;
    if (diff < 0) return '刚刚';
    if (diff < 60_000) return '刚刚';
    if (diff < 3600_000) return Math.floor(diff / 60_000) + ' 分钟前';
    if (diff < 86400_000) return Math.floor(diff / 3600_000) + ' 小时前';
    if (diff < 7 * 86400_000) return Math.floor(diff / 86400_000) + ' 天前';
    return fmt.dateTime(input).slice(0, 10);
  },
  dateTime(input) {
    if (!input) return '—';
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  },
  date(input) {
    if (!input) return '—';
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },
  truncate(text, max = 80) {
    const s = String(text ?? '');
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  },
};

/* ================= Markdown ================= */
export function md(input) {
  const source = String(input ?? '');
  if (!source.trim()) return '';

  // 1. 提取代码围栏
  const fences = [];
  let text = source.replace(/```([\w+#.-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
    fences.push({ lang: (lang || '').trim(), code });
    return `\u0000FENCE${fences.length - 1}\u0000`;
  });

  // 2. 行内代码占位
  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    inlineCodes.push(code);
    return `\u0000CODE${inlineCodes.length - 1}\u0000`;
  });

  // 3. 转义 HTML
  let html = escapeHtml(text);

  // 4. 链接、引用、粗体、斜体、删除线
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^\s)]+|\/[^\s)]+)\)/g, (m, label, url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  html = html.replace(/\[(\d{1,3})\]/g, '<span class="cite" data-cite="$1">$1</span>');
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  const restoreInline = (s) =>
    s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(inlineCodes[Number(i)] ?? '')}</code>`);

  // 5. 块级处理
  const lines = html.split(/\r?\n/);
  const out = [];
  let listType = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${restoreInline(paragraph.join('<br/>'))}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const openList = (type) => {
    if (listType === type) return;
    closeList();
    out.push(`<${type}>`);
    listType = type;
  };
  const renderTable = (rows) => {
    const cells = rows.map((row) =>
      row
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .split('|')
        .map((c) => c.trim())
    );
    const header = cells[0];
    const bodyRows = cells.slice(2);
    let table = '<table><thead><tr>' + header.map((c) => `<th>${restoreInline(c)}</th>`).join('') + '</tr></thead><tbody>';
    for (const row of bodyRows) {
      table += '<tr>' + row.map((c) => `<td>${restoreInline(c)}</td>`).join('') + '</tr>';
    }
    table += '</tbody></table>';
    return table;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\u0000FENCE(\d+)\u0000$/);
    if (fenceMatch) {
      flushParagraph();
      closeList();
      const fence = fences[Number(fenceMatch[1])];
      out.push(
        `<div class="codeblock"><div class="codeblock-head"><span>${escapeHtml(fence.lang || 'code')}</span><button class="btn ghost sm" data-md-copy="${escapeHtml(fence.code).replace(/"/g, '&quot;')}" type="button">复制</button></div><pre><code>${escapeHtml(fence.code)}</code></pre></div>`
      );
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      flushParagraph();
      closeList();
      const level = line.match(/^(#{1,4})\s+/)[1].length;
      out.push(`<h${level}>${restoreInline(line.replace(/^#{1,4}\s+/, ''))}</h${level}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushParagraph();
      closeList();
      out.push('<hr/>');
      continue;
    }
    // 表格
    if (line.includes('|') && lines[i + 1] && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushParagraph();
      closeList();
      const rows = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(lines[i]);
        i++;
      }
      i--;
      out.push(renderTable(rows));
      continue;
    }
    if (/^&gt;\s?/.test(line)) {
      flushParagraph();
      closeList();
      const quote = [line.replace(/^&gt;\s?/, '')];
      while (i + 1 < lines.length && /^&gt;\s?/.test(lines[i + 1])) {
        quote.push(lines[++i].replace(/^&gt;\s?/, ''));
      }
      out.push(`<blockquote>${restoreInline(quote.join('<br/>'))}</blockquote>`);
      continue;
    }
    if (/^[-*+]\s+/.test(line)) {
      flushParagraph();
      openList('ul');
      out.push(`<li>${restoreInline(line.replace(/^[-*+]\s+/, ''))}</li>`);
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      flushParagraph();
      openList('ol');
      out.push(`<li>${restoreInline(line.replace(/^\d+[.)]\s+/, ''))}</li>`);
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  flushParagraph();
  closeList();
  return out.join('\n');
}

/* 代码块复制（事件委托） */
document.addEventListener('click', async (event) => {
  const btn = event.target.closest?.('[data-md-copy]');
  if (!btn) return;
  event.preventDefault();
  try {
    await navigator.clipboard.writeText(btn.getAttribute('data-md-copy') || '');
    btn.textContent = '已复制';
    setTimeout(() => (btn.textContent = '复制'), 1200);
  } catch {
    toast('复制失败，请手动选择', 'warn');
  }
});

/* ================= Toast ================= */
let toastWrap = null;
export function toast(message, type = 'info', opts = {}) {
  if (!toastWrap) toastWrap = document.getElementById('toast-wrap') || document.body;
  const iconName = type === 'ok' ? 'check' : type === 'err' ? 'alert' : type === 'warn' ? 'alert' : 'info';
  const node = el('div', { class: `toast ${type}` });
  node.innerHTML = `${icon(iconName)}<div class="flex-1">${escapeHtml(message)}</div>`;
  toastWrap.appendChild(node);
  const remove = () => {
    node.classList.add('hide');
    setTimeout(() => node.remove(), 200);
  };
  const timer = setTimeout(remove, opts.timeout ?? 3600);
  node.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
  return remove;
}

/* ================= 弹层 ================= */
let modalCount = 0;
function openOverlay(kind, { title, body, actions = [], width, onClose }) {
  const root = document.getElementById('overlay-root') || document.body;
  const backdrop = el('div', { class: `${kind}-backdrop` });
  const panel = el('div', { class: kind });
  if (width) panel.style.width = typeof width === 'number' ? width + 'px' : width;
  const head = el('div', { class: `${kind}-head` });
  head.innerHTML = `<div class="${kind}-title">${escapeHtml(title || '')}</div><button class="modal-close" type="button" aria-label="关闭">×</button>`;
  const bodyNode = el('div', { class: `${kind}-body` });
  if (body instanceof Node) bodyNode.appendChild(body);
  else if (typeof body === 'string') bodyNode.innerHTML = body;
  panel.appendChild(head);
  panel.appendChild(bodyNode);
  let foot = null;
  if (kind === 'modal' && actions.length) {
    foot = el('div', { class: 'modal-foot' });
    panel.appendChild(foot);
  }
  backdrop.appendChild(panel);
  root.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  modalCount++;

  const close = () => {
    if (!backdrop.parentNode) return;
    backdrop.remove();
    modalCount = Math.max(0, modalCount - 1);
    if (modalCount === 0) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  head.querySelector('.modal-close')?.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop && kind === 'modal') close();
  });

  if (foot) {
    actions.forEach((action) => {
      const btn = el('button', { class: `btn ${action.cls || 'ghost'}`, type: 'button', text: action.label });
      btn.addEventListener('click', async () => {
        try {
          const result = await action.onClick?.(close);
          if (result !== false) close();
        } catch (err) {
          toast(err.message || '操作失败', 'err');
        }
      });
      foot.appendChild(btn);
    });
  }

  return { close, backdrop, panel, body: bodyNode };
}

export function modal(options) {
  return openOverlay('modal', options);
}
export function drawer(options) {
  return openOverlay('drawer', options);
}

export function confirmDialog({ title = '确认操作', message = '', confirmText = '确认', danger = false, cancelText = '取消' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const body = el('div', { class: 'md' }, el('p', { text: message }));
    const handle = modal({
      title,
      body,
      width: 430,
      onClose: () => {
        if (!settled) resolve(false);
      },
      actions: [
        { label: cancelText, cls: 'ghost', onClick: () => { settled = true; resolve(false); } },
        { label: confirmText, cls: danger ? 'danger' : 'primary', onClick: () => { settled = true; resolve(true); } },
      ],
    });
    handle;
  });
}

/* ================= 其他 UI ================= */
export const ui = {
  el,
  icon,
  badge(text, tone = 'neutral') {
    return `<span class="badge ${tone}">${escapeHtml(text)}</span>`;
  },
  chip(text, { active = false, 'data-x': dataX = '' } = {}) {
    return `<button type="button" class="chip ${active ? 'active' : ''}" ${dataX ? `data-x="${escapeHtml(dataX)}"` : ''}>${escapeHtml(text)}</button>`;
  },
  spinner(size = '') {
    return `<span class="spinner ${size}"></span>`;
  },
  empty({ iconName = 'spark', title = '暂无数据', desc = '', actionsHtml = '' } = {}) {
    return `<div class="empty"><div class="empty-icon">${icon(iconName)}</div><div class="empty-title">${escapeHtml(title)}</div>${desc ? `<div class="empty-desc">${escapeHtml(desc)}</div>` : ''}${actionsHtml ? `<div class="empty-actions">${actionsHtml}</div>` : ''}</div>`;
  },
  skeleton(w = '100%', h = 14) {
    return `<div class="skeleton" style="width:${typeof w === 'number' ? w + 'px' : w};height:${typeof h === 'number' ? h + 'px' : h}"></div>`;
  },
  sparkline(values = [], { height = 36, color = '#8b7bff', fill = true } = {}) {
    const nums = values.map((v) => Number(v) || 0);
    if (!nums.length) return '';
    const max = Math.max(...nums, 1);
    const min = Math.min(...nums, 0);
    const w = 100;
    const range = max - min || 1;
    const points = nums.map((v, i) => `${((i / Math.max(nums.length - 1, 1)) * w).toFixed(2)},${(height - ((v - min) / range) * (height - 4) - 2).toFixed(2)}`);
    const area = `0,${height} ${points.join(' ')} ${w},${height}`;
    const id = 'sp' + Math.random().toString(36).slice(2, 8);
    return `<svg viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block;overflow:visible">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      ${fill ? `<polygon points="${area}" fill="url(#${id})"/>` : ''}
      <polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg>`;
  },
  barChart({ labels = [], series = [], height = 140, colors = ['#8b7bff', '#45e3c4', '#5aa9ff'] } = {}) {
    if (!series.length) return '';
    const all = series.flatMap((s) => s.values.map((v) => Number(v) || 0));
    const max = Math.max(...all, 1);
    const groupW = 100 / Math.max(labels.length, 1);
    const barW = Math.min(groupW / (series.length + 0.6), 12);
    let bars = '';
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const val = Number(v) || 0;
        const h = (val / max) * (height - 22);
        const x = i * groupW + groupW / 2 - (series.length * barW) / 2 + si * barW;
        bars += `<rect x="${x.toFixed(2)}" y="${(height - 18 - h).toFixed(2)}" width="${(barW * 0.82).toFixed(2)}" height="${Math.max(h, 0.5).toFixed(2)}" rx="1" fill="${colors[si % colors.length]}" opacity="0.9"><title>${escapeHtml(s.name)}: ${val}</title></rect>`;
      });
    });
    const labelsHtml = labels
      .map((label, i) => `<text x="${(i * groupW + groupW / 2).toFixed(2)}" y="${height - 4}" font-size="3.4" fill="#6d7590" text-anchor="middle">${escapeHtml(String(label).slice(0, 8))}</text>`)
      .join('');
    return `<svg viewBox="0 0 100 ${height}" preserveAspectRatio="none" style="width:100%;height:${height}px;display:block">${bars}${labelsHtml}</svg>`;
  },
  donut(percentValue, { size = 54, color = '#8b7bff', label = '' } = {}) {
    const p = Math.max(0, Math.min(1, Number(percentValue) || 0));
    const r = 16;
    const c = 2 * Math.PI * r;
    return `<svg viewBox="0 0 40 40" style="width:${size}px;height:${size}px;display:block">
      <circle cx="20" cy="20" r="${r}" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="4"/>
      <circle cx="20" cy="20" r="${r}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"
        stroke-dasharray="${(c * p).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 20 20)"/>
      ${label ? `<text x="20" y="22" text-anchor="middle" font-size="8" fill="#e8ebf5">${escapeHtml(label)}</text>` : ''}
    </svg>`;
  },
  card({ title = '', sub = '', bodyHtml = '', actionHtml = '', cls = '' } = {}) {
    return `<div class="card ${cls}">${title ? `<div class="card-head"><div class="card-title">${escapeHtml(title)}${sub ? `<span class="sub">${escapeHtml(sub)}</span>` : ''}</div>${actionHtml || ''}</div>` : ''}<div class="card-body">${bodyHtml}</div></div>`;
  },
  async copy(text) {
    try {
      await navigator.clipboard.writeText(String(text));
      toast('已复制到剪贴板', 'ok', { timeout: 1600 });
      return true;
    } catch {
      toast('复制失败', 'warn');
      return false;
    }
  },
  debounce(fn, delay = 250) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  },
  loadCss(href) {
    return ensureCss(href);
  },
};

/* ================= 样式懒加载 ================= */
const cssLoaded = new Set();
export function ensureCss(href) {
  if (cssLoaded.has(href)) return;
  if (document.querySelector(`link[href="${href}"]`)) {
    cssLoaded.add(href);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
  cssLoaded.add(href);
}

/* ================= SSE ================= */
export const RUN_EVENTS = [
  'run.started',
  'status',
  'plan',
  'step.started',
  'step.done',
  'route',
  'thinking.delta',
  'tool.call',
  'tool.result',
  'approval.required',
  'approval.resolved',
  'agent.spawn',
  'agent.status',
  'agent.message',
  'agent.done',
  'citations',
  'memory.used',
  'guard.warning',
  'message.delta',
  'message.done',
  'run.done',
  'run.error',
];

/**
 * 订阅一次运行的事件流（自动回放 + 按 seq 去重）。
 * handlers: { onEvent?(event), onOpen?(), onError?(), 'run.done'?(data, event), ... }
 */
export function attachRun(runId, handlers = {}) {
  if (!runId) return () => {};
  const url = `/api/runs/${encodeURIComponent(runId)}/events`;
  const es = new EventSource(url);
  let lastSeq = 0;
  const dispatch = (name) => (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (data?.seq && data.seq <= lastSeq) return;
    if (data?.seq) lastSeq = data.seq;
    // 兼容两种帧格式：契约的 {seq,ts,data:{...}} 或历史扁平帧 {…payload, seq, ts}
    const hasEnvelope = data && typeof data === 'object' && data.data !== undefined;
    const payload = hasEnvelope
      ? data.data
      : Object.fromEntries(Object.entries(data || {}).filter(([key]) => !['seq', 'ts', 'type', 'data', 'eventName'].includes(key)));
    const meta = { seq: data?.seq, ts: data?.ts, type: name, eventName: name, data: payload };
    try {
      handlers[name]?.(payload, meta);
      handlers.onEvent?.({ ...meta, ...payload });
    } catch (err) {
      console.error('[attachRun] handler error', name, err);
    }
  };
  RUN_EVENTS.forEach((name) => es.addEventListener(name, dispatch(name)));
  es.onopen = () => handlers.onOpen?.();
  es.onerror = () => handlers.onError?.();
  return () => es.close();
}

export function attachSse(path, handlers = {}) {
  const es = new EventSource(path);
  es.onmessage = (event) => {
    try {
      handlers.onEvent?.(JSON.parse(event.data));
    } catch {
      /* ignore */
    }
  };
  if (handlers.events) {
    for (const [name, fn] of Object.entries(handlers.events)) {
      es.addEventListener(name, (event) => {
        try {
          fn(JSON.parse(event.data));
        } catch {
          /* ignore */
        }
      });
    }
  }
  es.onerror = () => handlers.onError?.();
  return () => es.close();
}

/* ================= Provider 元信息 ================= */
export function providerMeta(providerId) {
  const fromModels = state.models?.providers?.find((p) => p.id === providerId);
  const fromHealth = state.health?.providers?.find((p) => p.id === providerId);
  const p = fromModels || fromHealth || {};
  return {
    id: providerId,
    name: p.name || providerId || '未知模型',
    accent: p.accent || '#8b7bff',
    restricted: Boolean(p.restricted),
  };
}

export function providerBadge(providerId, modelId = '') {
  const meta = providerMeta(providerId);
  const label = modelId ? `${meta.name} · ${modelId}` : meta.name;
  return `<span class="badge brand" title="${escapeHtml(label)}"><span class="dot" style="background:${meta.accent}"></span>${escapeHtml(meta.name)}${modelId ? `<span class="mono" style="font-size:10px;opacity:.8">${escapeHtml(modelId)}</span>` : ''}</span>`;
}
