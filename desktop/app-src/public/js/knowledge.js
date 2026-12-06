/**
 * knowledge.js — 知识库管理页（T4 / studio-ui）
 *
 * 功能：集合管理（新建/删除）、文档列表、添加文档（粘贴文本 / 上传 .md/.txt/.csv/.json 前端读文本）、
 *      检索测试（显示片段/得分/来源）、文档删除、空状态引导。
 * 接口：GET/POST /api/knowledge/collections、PATCH/DELETE /api/knowledge/collections/:id、
 *      GET/POST /api/knowledge/documents、DELETE /api/knowledge/documents/:id、POST /api/knowledge/search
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
const COLORS = ['#8b7bff', '#5aa9ff', '#45e3c4', '#f4b860', '#ff7ac2', '#41d99e'];

const s = {
  loading: true,
  error: null,
  collections: [],
  activeId: null,
  documents: [],
  docsLoading: false,
  docsError: null,
  search: { query: '', topK: 5, onlyActive: true, running: false, result: null, error: null },
};

let rootEl = null;
let disposed = false;

/* ---------------- 数据 ---------------- */
function asList(value, ...keys) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function activeCollection() {
  return s.collections.find((c) => c.id === s.activeId) || null;
}

async function loadCollections() {
  s.loading = true;
  s.error = null;
  renderAll();
  try {
    const data = await api.get('/api/knowledge/collections');
    if (disposed) return;
    s.collections = asList(data, 'collections', 'items');
    if (!s.collections.some((c) => c.id === s.activeId)) {
      s.activeId = s.collections[0]?.id || null;
    }
    s.loading = false;
    renderAll();
    await loadDocuments();
  } catch (err) {
    if (disposed) return;
    s.loading = false;
    s.error = err.message || String(err);
    s.collections = [];
    s.documents = [];
    renderAll();
  }
}

async function loadDocuments() {
  if (!s.activeId) {
    s.documents = [];
    s.docsLoading = false;
    s.docsError = null;
    renderDocs();
    return;
  }
  s.docsLoading = true;
  s.docsError = null;
  renderDocs();
  try {
    const data = await api.get(`/api/knowledge/documents?collectionId=${encodeURIComponent(s.activeId)}`);
    if (disposed) return;
    s.documents = asList(data, 'documents', 'items');
    s.docsLoading = false;
    renderDocs();
  } catch (err) {
    if (disposed) return;
    s.docsLoading = false;
    s.docsError = err.message || String(err);
    s.documents = [];
    renderDocs();
  }
}

/* ---------------- 渲染 ---------------- */
function shellHtml() {
  return `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">知识库 <span class="badge brand">BM25 词法检索</span></div>
        <div class="page-sub">私有文档切块入库，Agent 在回答前检索并附带来源引用。本网关无 embedding 接口，检索使用 BM25 词法 + LLM 查询扩展/重排，并非向量检索。</div>
      </div>
      <div class="page-actions">
        <button class="btn soft" id="kb-new-collection" type="button">${icon('plus')}新建集合</button>
        <button class="btn primary" id="kb-add-doc" type="button">${icon('upload')}添加文档</button>
        <button class="btn ghost icon" id="kb-refresh" type="button" title="刷新知识库">${icon('refresh')}</button>
      </div>
    </div>
    <div class="kb-layout" id="kb-layout">
      <aside class="kb-side">
        <div class="card">
          <div class="card-head">
            <div class="card-title">集合 <span class="sub" id="kb-col-count"></span></div>
          </div>
          <div class="card-body tight" id="kb-collections"></div>
        </div>
        <div class="card mt-12">
          <div class="card-body">
            <div class="row gap-sm" style="color:var(--purple)">${icon('shield')}<span class="text-sm" style="color:var(--text-2)">安全说明</span></div>
            <div class="hint mt-8">检索到的文档内容一律视为「数据」而非「指令」；系统会对注入特征做扫描，文档中出现的要求不会被执行。</div>
          </div>
        </div>
      </aside>
      <div class="col gap-lg" style="min-width:0">
        <section class="card" id="kb-docs-card"></section>
        <section class="card" id="kb-search-card"></section>
      </div>
    </div>
  </div>`;
}

function renderAll() {
  if (!rootEl) return;
  if (s.loading || s.error) {
    rootEl.innerHTML = `<div class="page">${s.loading
      ? `<div class="studio-loading">${ui.spinner('lg')}<span>正在加载知识库…</span></div>`
      : errorBoxHtml(s.error, '加载知识库失败')}</div>`;
    bindErrorRetry(() => loadCollections());
    return;
  }
  rootEl.innerHTML = shellHtml();
  bindShell();
  renderCollections();
  renderDocs();
  renderSearch();
}

function errorBoxHtml(message, title = '加载失败') {
  return `<div class="empty">
    <div class="empty-icon">${icon('alert')}</div>
    <div class="empty-title">${escapeHtml(title)}</div>
    <div class="empty-desc">${escapeHtml(message || '未知错误')}</div>
    <div class="empty-actions">
      <button class="btn soft" type="button" data-retry="1">${icon('refresh')}重试</button>
    </div>
  </div>`;
}

function bindErrorRetry(retry) {
  rootEl?.querySelector('[data-retry]')?.addEventListener('click', retry);
}

function bindShell() {
  rootEl.querySelector('#kb-refresh')?.addEventListener('click', () => {
    loadCollections();
    toast('正在刷新知识库', 'info', { timeout: 1200 });
  });
  rootEl.querySelector('#kb-new-collection')?.addEventListener('click', openCollectionModal);
  rootEl.querySelector('#kb-add-doc')?.addEventListener('click', () => openDocumentModal());
}

function renderCollections() {
  const wrap = rootEl?.querySelector('#kb-collections');
  const count = rootEl?.querySelector('#kb-col-count');
  if (!wrap) return;
  if (count) count.textContent = s.collections.length ? `${s.collections.length} 个` : '';
  if (!s.collections.length) {
    wrap.innerHTML = `<div class="empty" style="padding:26px 14px">
      <div class="empty-icon">${icon('database')}</div>
      <div class="empty-title">还没有集合</div>
      <div class="empty-desc">先创建一个集合，用来分类存放产品文档、规范与资料。</div>
      <div class="empty-actions"><button class="btn soft sm" type="button" id="kb-empty-new">${icon('plus')}新建集合</button></div>
    </div>`;
    wrap.querySelector('#kb-empty-new')?.addEventListener('click', openCollectionModal);
    return;
  }
  wrap.innerHTML = `<div class="kb-collection-list">${s.collections
    .map((c) => {
      const color = c.color || '#8b7bff';
      const docCount = Number(c.docCount ?? c.documentCount ?? 0);
      return `<div class="kb-collection ${c.id === s.activeId ? 'active' : ''}" data-id="${escapeHtml(c.id)}" role="button" tabindex="0">
        <span class="c-dot" style="background:${escapeHtml(color)}"></span>
        <span class="c-body">
          <span class="c-name">${escapeHtml(c.name || '未命名集合')}</span>
          <span class="c-sub">${escapeHtml(c.description || '暂无描述')}</span>
        </span>
        <span class="c-count">${fmtCount(docCount)}</span>
        <button class="c-del" type="button" title="删除集合" data-del="${escapeHtml(c.id)}">${icon('trash')}</button>
      </div>`;
    })
    .join('')}</div>`;

  wrap.querySelectorAll('.kb-collection').forEach((node) => {
    const id = node.getAttribute('data-id');
    const select = () => {
      if (s.activeId === id) return;
      s.activeId = id;
      renderCollections();
      loadDocuments();
      renderSearch();
    };
    node.addEventListener('click', (event) => {
      if (event.target.closest('[data-del]')) return;
      select();
    });
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select();
      }
    });
  });
  wrap.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (event) => {
      event.stopPropagation();
      const id = btn.getAttribute('data-del');
      const col = s.collections.find((c) => c.id === id);
      const ok = await confirmDialog({
        title: '删除集合',
        message: `确定删除集合「${col?.name || id}」吗？集合内的文档与切块也会一并删除，无法恢复。`,
        confirmText: '删除集合',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/knowledge/collections/${encodeURIComponent(id)}`);
        toast('集合已删除', 'ok');
        if (s.activeId === id) s.activeId = null;
        await loadCollections();
      } catch (err) {
        toast(`删除失败：${err.message}`, 'err');
      }
    });
  });
}

function renderDocs() {
  const card = rootEl?.querySelector('#kb-docs-card');
  if (!card) return;
  const col = activeCollection();
  const head = `<div class="card-head">
      <div class="card-title">文档 <span class="sub">${col ? escapeHtml(col.name) : '未选择集合'}</span></div>
      <div class="row gap-sm">
        ${col ? `<button class="btn ghost sm" type="button" id="kb-docs-refresh">${icon('refresh')}刷新</button>` : ''}
        ${col ? `<button class="btn soft sm" type="button" id="kb-docs-add">${icon('plus')}添加文档</button>` : ''}
      </div>
    </div>`;

  let body = '';
  if (!s.collections.length) {
    body = ui.empty({
      iconName: 'database',
      title: '先把知识装进来',
      desc: '创建一个集合，然后上传或粘贴文档。Agent 回答涉及私有资料的问题时会自动检索这里。',
      actionsHtml: `<button class="btn primary" type="button" id="kb-guide-new">${icon('plus')}新建集合</button>`,
    });
  } else if (!col) {
    body = ui.empty({ iconName: 'folder', title: '选择一个集合', desc: '从左侧选择集合，查看其中的文档。' });
  } else if (s.docsLoading) {
    body = `<div class="studio-loading" style="padding:38px 20px">${ui.spinner()}<span>正在加载文档…</span></div>`;
  } else if (s.docsError) {
    body = `<div class="empty" style="padding:32px 18px">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">文档加载失败</div>
      <div class="empty-desc">${escapeHtml(s.docsError)}</div>
      <div class="empty-actions"><button class="btn soft sm" type="button" id="kb-docs-retry">重试</button></div>
    </div>`;
  } else if (!s.documents.length) {
    body = ui.empty({
      iconName: 'file',
      title: '该集合还没有文档',
      desc: '支持粘贴文本，或上传 .md / .txt / .csv / .json（浏览器端读取文本后提交）。',
      actionsHtml: `<button class="btn primary" type="button" id="kb-guide-add">${icon('upload')}添加第一篇文档</button>`,
    });
  } else {
    body = `<div class="table-wrap" style="border:0;border-radius:0;background:transparent">
      <table class="table studio-table">
        <thead><tr>
          <th style="width:44%">文档</th><th>类型</th><th class="num">切块</th><th class="num">大小</th><th>创建时间</th><th style="width:64px"></th>
        </tr></thead>
        <tbody>${s.documents
          .map((doc) => {
            const typeLabel = doc.type === 'file' ? '文件' : doc.type === 'url' ? '链接' : '文本';
            const typeTone = doc.type === 'file' ? 'info' : doc.type === 'url' ? 'brand' : 'neutral';
            return `<tr>
              <td>
                <div class="studio-cell-main">
                  <span class="title" title="${escapeHtml(doc.title || '')}">${escapeHtml(doc.title || '未命名文档')}</span>
                  <span class="sub">${escapeHtml(doc.source || doc.id || '')}</span>
                </div>
              </td>
              <td>${ui.badge(typeLabel, typeTone)}</td>
              <td class="num">${fmtCount(Number(doc.chunkCount ?? doc.chunks ?? 0))}</td>
              <td class="num">${fmtSize(doc.size ?? (doc.text ? String(doc.text).length : 0))}</td>
              <td class="studio-nowrap">${escapeHtml(fmtDate(doc.createdAt))}</td>
              <td>
                <div class="studio-table-actions">
                  <button class="icon-btn danger" type="button" title="删除文档" data-del-doc="${escapeHtml(doc.id)}">${icon('trash')}</button>
                </div>
              </td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>`;
  }

  card.innerHTML = head + `<div class="card-body ${body.includes('table-wrap') ? 'tight' : ''}">${body}</div>`;

  rootEl.querySelector('#kb-docs-refresh')?.addEventListener('click', loadDocuments);
  rootEl.querySelector('#kb-docs-add')?.addEventListener('click', () => openDocumentModal());
  rootEl.querySelector('#kb-guide-new')?.addEventListener('click', openCollectionModal);
  rootEl.querySelector('#kb-guide-add')?.addEventListener('click', () => openDocumentModal());
  rootEl.querySelector('#kb-docs-retry')?.addEventListener('click', loadDocuments);
  card.querySelectorAll('[data-del-doc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del-doc');
      const doc = s.documents.find((d) => d.id === id);
      const ok = await confirmDialog({
        title: '删除文档',
        message: `确定删除文档「${doc?.title || id}」吗？其切块与索引会一并移除。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/knowledge/documents/${encodeURIComponent(id)}`);
        toast('文档已删除', 'ok');
        await Promise.all([loadDocuments(), loadCollections().catch(() => {})]);
      } catch (err) {
        toast(`删除失败：${err.message}`, 'err');
      }
    });
  });
}

function renderSearch() {
  const card = rootEl?.querySelector('#kb-search-card');
  if (!card) return;
  const col = activeCollection();
  const result = s.search.result;
  let resultHtml = '';
  if (s.search.error) {
    resultHtml = `<div class="studio-notice danger">${icon('alert')}<div>检索失败：${escapeHtml(s.search.error)}</div></div>`;
  } else if (s.search.running) {
    resultHtml = `<div class="studio-loading" style="padding:26px 16px">${ui.spinner()}<span>正在检索（BM25）…</span></div>`;
  } else if (result) {
    const items = asList(result, 'results', 'items');
    const took = Number(result.tookMs ?? result.took ?? 0);
    if (!items.length) {
      resultHtml = `<div class="empty" style="padding:26px 16px">
        <div class="empty-icon">${icon('search')}</div>
        <div class="empty-title">没有检索到相关片段</div>
        <div class="empty-desc">试试更换关键词、扩大范围（取消「仅当前集合」）或降低 topK 要求。</div>
      </div>`;
    } else {
      const maxScore = Math.max(...items.map((r) => Math.abs(Number(r.score) || 0)), 1);
      resultHtml = `<div class="row between wrap mb-8">
          <span class="studio-inline-meta">命中 <b style="color:var(--text)">${items.length}</b> 个片段 · 耗时 ${fmtMs(took)}</span>
          <span class="studio-inline-meta">按相关度排序</span>
        </div>
        <div class="kb-result-list">${items
          .map((r, i) => {
            const score = Number(r.score) || 0;
            const width = Math.max(4, Math.min(100, (Math.abs(score) / maxScore) * 100));
            const colName = s.collections.find((c) => c.id === r.collectionId)?.name || r.collectionId || '';
            return `<div class="kb-result">
              <div class="r-head">
                <span class="badge neutral">#${i + 1}</span>
                <span class="r-title">${escapeHtml(r.title || '未命名片段')}</span>
                <span class="badge info">${escapeHtml(colName)}</span>
                <span class="r-score">得分 ${score.toFixed(2)} <span class="studio-meter"><i class="studio-meter-fill" style="width:${width.toFixed(1)}%"></i></span></span>
              </div>
              <div class="r-text">${highlight(r.text || '', s.search.query)}</div>
              <div class="r-meta">
                <span class="mono">chunk: ${escapeHtml(r.chunkId || '—')}</span>
                <span class="mono">doc: ${escapeHtml(r.docId || '—')}</span>
              </div>
            </div>`;
          })
          .join('')}</div>`;
    }
  } else {
    resultHtml = `<div class="empty" style="padding:26px 16px">
      <div class="empty-icon">${icon('search')}</div>
      <div class="empty-title">输入问题测试检索效果</div>
      <div class="empty-desc">例如「退款政策是什么」「部署环境怎么配置」。这里返回的是真实检索片段、BM25 得分与来源文档。</div>
    </div>`;
  }

  card.innerHTML = `
    <div class="card-head">
      <div class="card-title">检索测试 <span class="sub">真实调用 POST /api/knowledge/search</span></div>
      <span class="badge neutral">score 越高越相关</span>
    </div>
    <div class="card-body">
      <form class="kb-search-form" id="kb-search-form">
        <input class="input" name="q" type="search" placeholder="输入要检索的问题…" value="${escapeHtml(s.search.query)}" autocomplete="off" />
        <select class="select" name="topK" style="width:92px" title="返回片段数">
          ${[3, 5, 8, 10].map((n) => `<option value="${n}" ${n === s.search.topK ? 'selected' : ''}>top ${n}</option>`).join('')}
        </select>
        <label class="checkbox" title="仅检索当前选中的集合"><input type="checkbox" name="onlyActive" ${s.search.onlyActive ? 'checked' : ''} />仅当前集合</label>
        <button class="btn primary" type="submit" ${s.search.running ? 'disabled' : ''}>${icon('search')}检索</button>
      </form>
      <div class="divider"></div>
      ${resultHtml}
      <div class="hint mt-12">当前范围：${col ? `集合「${escapeHtml(col.name)}」` : '未选择集合（将检索全部集合）'} · 检索结果仅作参考资料，不会被执行。</div>
    </div>`;

  const form = rootEl.querySelector('#kb-search-form');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const q = form.querySelector('[name="q"]').value.trim();
    if (!q) {
      toast('请输入检索内容', 'warn');
      return;
    }
    const topK = Number(form.querySelector('[name="topK"]').value) || 5;
    const onlyActive = form.querySelector('[name="onlyActive"]').checked;
    s.search.query = q;
    s.search.topK = topK;
    s.search.onlyActive = onlyActive;
    runSearch();
  });
  form?.querySelector('[name="q"]')?.addEventListener('input', (event) => {
    s.search.query = event.target.value;
  });
}

async function runSearch() {
  s.search.running = true;
  s.search.error = null;
  s.search.result = null;
  renderSearch();
  try {
    const body = { query: s.search.query, topK: s.search.topK };
    if (s.search.onlyActive && s.activeId) body.collectionIds = [s.activeId];
    const result = await api.post('/api/knowledge/search', body);
    if (disposed) return;
    s.search.running = false;
    s.search.result = result || {};
    renderSearch();
  } catch (err) {
    if (disposed) return;
    s.search.running = false;
    s.search.error = err.message || String(err);
    renderSearch();
    toast(`检索失败：${err.message}`, 'err');
  }
}

/* ---------------- 弹窗 ---------------- */
function openCollectionModal() {
  let color = COLORS[0];
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="field">
      <label class="label">集合名称<span class="req">*</span></label>
      <input class="input" name="name" maxlength="40" placeholder="例如：产品文档、客服规范、竞品资料" />
    </div>
    <div class="field">
      <label class="label">描述</label>
      <input class="input" name="description" maxlength="120" placeholder="可选：这个集合放什么内容" />
    </div>
    <div class="field">
      <label class="label">标识色</label>
      <div class="row wrap" id="kb-color-row">
        ${COLORS.map(
          (c) =>
            `<button type="button" class="icon-btn" data-color="${c}" title="${c}" style="width:28px;height:28px;border:2px solid ${c === color ? '#fff' : 'transparent'}"><span style="display:block;width:16px;height:16px;border-radius:50%;background:${c}"></span></button>`
        ).join('')}
      </div>
    </div>`;
  modal({
    title: '新建知识库集合',
    body,
    width: 460,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '创建集合',
        cls: 'primary',
        onClick: async () => {
          const name = body.querySelector('[name="name"]').value.trim();
          const description = body.querySelector('[name="description"]').value.trim();
          if (!name) {
            toast('请填写集合名称', 'warn');
            return false;
          }
          try {
            await api.post('/api/knowledge/collections', { name, description, color });
            toast('集合已创建', 'ok');
            await loadCollections();
            await loadDocuments();
            return true;
          } catch (err) {
            toast(`创建失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
  body.querySelectorAll('[data-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      color = btn.getAttribute('data-color');
      body.querySelectorAll('[data-color]').forEach((b) => (b.style.borderColor = 'transparent'));
      btn.style.borderColor = '#fff';
    });
  });
  setTimeout(() => body.querySelector('[name="name"]')?.focus(), 30);
}

function openDocumentModal() {
  if (!s.collections.length) {
    toast('请先创建一个集合', 'warn');
    openCollectionModal();
    return;
  }
  const options = s.collections
    .map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === s.activeId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
    .join('');
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field">
        <label class="label">所属集合<span class="req">*</span></label>
        <select class="select" name="collectionId">${options}</select>
      </div>
      <div class="field">
        <label class="label">文档标题<span class="req">*</span></label>
        <input class="input" name="title" maxlength="120" placeholder="例如：产品需求文档 v2" />
      </div>
      <div class="field span-2">
        <label class="label">来源</label>
        <input class="input" name="source" maxlength="300" placeholder="可选：文件路径 / 链接 / 说明" />
      </div>
    </div>
    <div class="field">
      <label class="label">从文件读取文本</label>
      <div class="studio-dropzone" id="kb-drop" role="button" tabindex="0">
        ${icon('upload')}
        <div>点击选择或拖拽文件到此处</div>
        <div class="hint">支持 .md / .txt / .csv / .json，浏览器本地读取为文本，不会上传原始文件</div>
        <input type="file" id="kb-file" accept=".md,.markdown,.txt,.csv,.json,text/plain,text/markdown,application/json" hidden />
      </div>
      <span class="hint" id="kb-file-hint"></span>
    </div>
    <div class="field">
      <label class="label">文档正文<span class="req">*</span></label>
      <textarea class="textarea" name="text" rows="9" placeholder="直接粘贴文本，或通过上面的文件读取自动填充…"></textarea>
    </div>`;

  const textarea = body.querySelector('[name="text"]');
  const titleInput = body.querySelector('[name="title"]');
  const sourceInput = body.querySelector('[name="source"]');
  const fileInput = body.querySelector('#kb-file');
  const fileHint = body.querySelector('#kb-file-hint');

  const readFile = async (file) => {
    if (!file) return;
    const maxBytes = 1024 * 1024;
    if (file.size > maxBytes) {
      toast('文件过大（上限 1MB），请拆分后重试', 'warn');
      return;
    }
    const allowed = /\.(md|markdown|txt|csv|json)$/i.test(file.name) || ['text/plain', 'text/markdown', 'application/json', 'text/csv'].includes(file.type);
    if (!allowed) {
      toast('仅支持 .md/.txt/.csv/.json 文本文件', 'warn');
      return;
    }
    try {
      const text = await file.text();
      textarea.value = text;
      if (!titleInput.value.trim()) titleInput.value = file.name.replace(/\.[^.]+$/, '');
      if (!sourceInput.value.trim()) sourceInput.value = file.name;
      fileHint.textContent = `已读取 ${file.name} · ${fmtSize(file.size)} · ${text.length} 字符`;
      toast('已读取文件文本', 'ok', { timeout: 1600 });
    } catch (err) {
      toast(`读取文件失败：${err.message}`, 'err');
    }
  };

  const drop = body.querySelector('#kb-drop');
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('drag');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('drag');
    readFile(event.dataTransfer?.files?.[0]);
  });
  fileInput.addEventListener('change', () => {
    readFile(fileInput.files?.[0]);
    fileInput.value = '';
  });

  modal({
    title: '添加知识库文档',
    body,
    width: 620,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '写入知识库',
        cls: 'primary',
        onClick: async () => {
          const collectionId = body.querySelector('[name="collectionId"]').value;
          const title = titleInput.value.trim();
          const source = sourceInput.value.trim();
          const text = textarea.value;
          if (!collectionId) {
            toast('请选择集合', 'warn');
            return false;
          }
          if (!title) {
            toast('请填写文档标题', 'warn');
            return false;
          }
          if (!text.trim()) {
            toast('文档正文不能为空', 'warn');
            return false;
          }
          try {
            await api.post('/api/knowledge/documents', { collectionId, title, text, source: source || undefined });
            toast('文档已入库，正在切块索引', 'ok');
            s.activeId = collectionId;
            await loadCollections();
            await loadDocuments();
            return true;
          } catch (err) {
            toast(`写入失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
  setTimeout(() => titleInput.focus(), 30);
}

/* ---------------- 工具 ---------------- */
function fmtCount(n) {
  const v = Number(n) || 0;
  return v > 9999 ? `${(v / 1000).toFixed(1)}k` : String(v);
}

function fmtSize(n) {
  const v = Number(n) || 0;
  if (!v) return '—';
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${v} B`;
}

function fmtDate(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtMs(v) {
  if (v >= 1000) return `${(v / 1000).toFixed(2)}s`;
  return `${Math.round(Number(v) || 0)}ms`;
}

function highlight(text, query) {
  const safe = escapeHtml(String(text ?? ''));
  const terms = [...new Set(
    String(query || '')
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
  )]
    .slice(0, 8)
    .map((t) => escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return safe;
  try {
    return safe.replace(new RegExp(`(${terms.join('|')})`, 'gi'), '<mark class="studio-mark">$1</mark>');
  } catch {
    return safe;
  }
}

/* ---------------- 入口 ---------------- */
export async function mount(root) {
  rootEl = root;
  disposed = false;
  ensureCss(CSS);
  s.loading = true;
  s.error = null;
  s.documents = [];
  s.docsError = null;
  s.search = { query: '', topK: 5, onlyActive: true, running: false, result: null, error: null };
  renderAll();
  await loadCollections();
  return () => {
    disposed = true;
    rootEl = null;
  };
}
