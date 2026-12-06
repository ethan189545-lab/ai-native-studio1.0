/**
 * evals.js — 评测与进化页（T4 / studio-ui）
 *
 * 功能：评测用例 CRUD、批量运行（POST 后轮询 GET /api/evals/runs/:id 直到 done）、
 *      结果表（分数/通过/模型/提示词版本）、历史运行、提示词版本面板（查看全文/新建/激活/回滚）、
 *      负反馈箱 + 生成优化草案（POST /api/prompts/:key/optimize）。
 * 接口：/api/evals/cases、/api/evals/run、/api/evals/runs、/api/prompts、/api/feedback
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
const PROFILE_FALLBACK = [
  { id: 'quality', label: '质量优先' },
  { id: 'balanced', label: '均衡' },
  { id: 'speed', label: '速度优先' },
  { id: 'cost', label: '成本优先' },
];

const s = {
  models: null,
  cases: { loading: true, error: null, items: [], selected: new Set() },
  runs: { loading: true, error: null, items: [], activeId: null, active: null, detailLoading: false, detailError: null },
  prompts: { loading: true, error: null, items: [], activeKey: null, detail: null, detailLoading: false, detailError: null },
  feedback: { loading: true, error: null, items: [], stats: null, rating: 'all', selected: new Set() },
  polling: { timer: null, runId: null, failures: 0, active: false },
};

let rootEl = null;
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

function fmtDate(input) {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtMs(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}s`;
  return `${Math.round(n)}ms`;
}

function fmtTokens(v) {
  const n = Number(v) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function providerName(providerId) {
  return s.models?.providers?.find((p) => p.id === providerId)?.name || providerId || '自动';
}

function caseName(caseId) {
  return s.cases.items.find((c) => c.id === caseId)?.name || caseId || '—';
}

function providers() {
  return asList(s.models, 'providers').filter((p) => !p.restricted);
}

function profiles() {
  return asList(s.models, 'profiles').length ? asList(s.models, 'profiles') : PROFILE_FALLBACK;
}

function statusBadge(status) {
  if (status === 'done') return ui.badge('已完成', 'ok');
  if (status === 'running') return ui.badge('执行中', 'info');
  if (status === 'failed') return ui.badge('失败', 'err');
  return ui.badge(status || '未知', 'neutral');
}

function emptyBox(title, desc, iconName, actionsHtml = '') {
  return ui.empty({ iconName, title, desc, actionsHtml });
}

/* ---------------- 模型目录（跑分选项用） ---------------- */
async function ensureModels() {
  if (state.models?.providers?.length) {
    s.models = state.models;
    return;
  }
  try {
    s.models = await api.get('/api/models');
  } catch {
    s.models = null;
  }
}

/* ---------------- 摘要 ---------------- */
function renderSummary() {
  const host = rootEl?.querySelector('#eval-summary');
  if (!host) return;
  const latestRun = s.runs.items[0];
  const negatives = s.feedback.items.filter((f) => f.rating === 'down' || f.rating === 'correction');
  const stats = s.feedback.stats || {};
  const promptCount = s.prompts.items.length;
  host.innerHTML = `
    <div class="stat">
      <div class="stat-label">${icon('flask', 'sm')}评测用例</div>
      <div class="stat-value">${s.cases.loading ? '—' : s.cases.items.length}<span class="unit">条</span></div>
      <div class="stat-delta">已选 ${s.cases.selected.size} 条</div>
    </div>
    <div class="stat">
      <div class="stat-label">${icon('play', 'sm')}评测运行</div>
      <div class="stat-value">${s.runs.loading ? '—' : s.runs.items.length}<span class="unit">次</span></div>
      <div class="stat-delta">${latestRun ? `最近：${escapeHtml(fmtDate(latestRun.createdAt))}` : '暂无运行'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">${icon('check', 'sm')}最近通过率</div>
      <div class="stat-value">${latestRun?.summary?.passRate != null ? pct(latestRun.summary.passRate) : '—'}</div>
      <div class="stat-delta">${latestRun?.summary?.avgScore != null ? `平均分 ${num(latestRun.summary.avgScore).toFixed(1)}` : '完成一次评测后显示'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">${icon('layers', 'sm')}提示词</div>
      <div class="stat-value">${s.prompts.loading ? '—' : promptCount}<span class="unit">个</span></div>
      <div class="stat-delta">版本化 · 可激活回滚</div>
    </div>
    <div class="stat">
      <div class="stat-label">${icon('thumbs-down', 'sm')}负反馈</div>
      <div class="stat-value">${s.feedback.loading ? '—' : negatives.length}</div>
      <div class="stat-delta">赞 ${num(stats.up)} · 踩 ${num(stats.down)} · 纠正 ${num(stats.correction)}</div>
    </div>`;
}

/* ---------------- 用例 ---------------- */
async function loadCases() {
  s.cases.loading = true;
  s.cases.error = null;
  renderCases();
  try {
    const data = await api.get('/api/evals/cases');
    if (disposed) return;
    s.cases.items = asList(data, 'cases', 'items');
    const ids = new Set(s.cases.items.map((c) => c.id));
    s.cases.selected = new Set([...s.cases.selected].filter((id) => ids.has(id)));
    s.cases.loading = false;
    renderCases();
    renderSummary();
  } catch (err) {
    if (disposed) return;
    s.cases.loading = false;
    s.cases.error = err.message || String(err);
    s.cases.items = [];
    renderCases();
  }
}

function renderCases() {
  const host = rootEl?.querySelector('#eval-cases');
  if (!host) return;
  let body = '';
  if (s.cases.loading) {
    body = `<div class="studio-loading" style="padding:34px">${ui.spinner()}<span>正在加载评测用例…</span></div>`;
  } else if (s.cases.error) {
    body = `<div class="empty" style="padding:28px 16px">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">用例加载失败</div>
      <div class="empty-desc">${escapeHtml(s.cases.error)}</div>
      <div class="empty-actions"><button class="btn soft sm" type="button" data-retry-cases="1">重试</button></div>
    </div>`;
  } else if (!s.cases.items.length) {
    body = emptyBox(
      '还没有评测用例',
      '评测用例由输入、期望关键词与评分标准组成。批量运行后会用 eval.judge 模型真实打分，并留存提示词版本与模型信息。',
      'flask',
      `<button class="btn primary" type="button" id="eval-case-empty-new">${icon('plus')}新建用例</button>`
    );
  } else {
    body = `<div class="table-wrap" style="border:0;border-radius:0;background:transparent">
      <table class="table studio-table">
        <thead><tr>
          <th style="width:34px"><input type="checkbox" id="eval-case-all" title="全选" ${s.cases.selected.size === s.cases.items.length ? 'checked' : ''} /></th>
          <th style="width:26%">用例</th><th>期望关键词</th><th style="width:24%">评分标准</th><th>标签</th><th>创建时间</th><th style="width:104px"></th>
        </tr></thead>
        <tbody>${s.cases.items
          .map((c) => {
            const keywords = asList(c, 'expectedKeywords');
            const tags = asList(c, 'tags');
            return `<tr>
              <td><input type="checkbox" data-case-select="${escapeHtml(c.id)}" ${s.cases.selected.has(c.id) ? 'checked' : ''} /></td>
              <td><div class="studio-cell-main"><span class="title">${escapeHtml(c.name || '未命名用例')}</span><span class="sub" title="${escapeHtml(c.input || '')}">${escapeHtml(String(c.input || '').slice(0, 60))}</span></div></td>
              <td>${keywords.length ? keywords.map((k) => `<span class="tag">${escapeHtml(k)}</span>`).join(' ') : '<span class="muted">—</span>'}</td>
              <td style="font-size:11.5px">${escapeHtml(String(c.rubric || '—').slice(0, 76))}</td>
              <td>${tags.length ? tags.map((t) => ui.badge(t, 'neutral')).join(' ') : '<span class="muted">—</span>'}</td>
              <td class="studio-nowrap">${escapeHtml(fmtDate(c.createdAt))}</td>
              <td><div class="studio-table-actions">
                <button class="btn ghost sm" type="button" data-case-run="${escapeHtml(c.id)}">单跑</button>
                <button class="icon-btn" type="button" title="编辑" data-case-edit="${escapeHtml(c.id)}">${icon('edit')}</button>
                <button class="icon-btn danger" type="button" title="删除" data-case-del="${escapeHtml(c.id)}">${icon('trash')}</button>
              </div></td>
            </tr>`;
          })
          .join('')}</tbody>
      </table>
    </div>`;
  }

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">评测用例 <span class="sub">${s.cases.loading ? '' : `${s.cases.items.length} 条 · 已选 ${s.cases.selected.size} 条`}</span></div>
      <div class="row gap-sm wrap">
        <button class="btn ghost sm" type="button" id="eval-cases-refresh">${icon('refresh')}刷新</button>
        <button class="btn soft sm" type="button" id="eval-case-new">${icon('plus')}新建用例</button>
        <button class="btn primary sm" type="button" id="eval-run-open">${icon('play')}运行评测</button>
      </div>
    </div>
    <div class="card-body ${body.includes('table-wrap') ? 'tight' : ''}">${body}</div>`;

  host.querySelector('#eval-cases-refresh')?.addEventListener('click', loadCases);
  host.querySelector('#eval-case-new')?.addEventListener('click', () => openCaseModal());
  host.querySelector('#eval-case-empty-new')?.addEventListener('click', () => openCaseModal());
  host.querySelector('#eval-run-open')?.addEventListener('click', openRunModal);
  host.querySelector('[data-retry-cases]')?.addEventListener('click', loadCases);
  host.querySelector('#eval-case-all')?.addEventListener('change', (event) => {
    if (event.target.checked) s.cases.items.forEach((c) => s.cases.selected.add(c.id));
    else s.cases.selected.clear();
    renderCases();
    renderSummary();
  });
  host.querySelectorAll('[data-case-select]').forEach((input) => {
    input.addEventListener('change', () => {
      const id = input.getAttribute('data-case-select');
      if (input.checked) s.cases.selected.add(id);
      else s.cases.selected.delete(id);
      renderCases();
      renderSummary();
    });
  });
  host.querySelectorAll('[data-case-run]').forEach((btn) => {
    btn.addEventListener('click', () => openRunModal([btn.getAttribute('data-case-run')]));
  });
  host.querySelectorAll('[data-case-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = s.cases.items.find((c) => c.id === btn.getAttribute('data-case-edit'));
      if (item) openCaseModal(item);
    });
  });
  host.querySelectorAll('[data-case-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-case-del');
      const item = s.cases.items.find((c) => c.id === id);
      const ok = await confirmDialog({
        title: '删除评测用例',
        message: `确定删除用例「${item?.name || id}」吗？历史评测结果仍会保留。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/evals/cases/${encodeURIComponent(id)}`);
        s.cases.selected.delete(id);
        toast('用例已删除', 'ok');
        await loadCases();
      } catch (err) {
        toast(`删除失败：${err.message}`, 'err');
      }
    });
  });
}

function openCaseModal(existing = null) {
  const isEdit = Boolean(existing);
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field span-2">
        <label class="label">用例名称<span class="req">*</span></label>
        <input class="input" name="name" maxlength="80" placeholder="例如：知识库检索引用准确性" value="${escapeHtml(existing?.name || '')}" />
      </div>
      <div class="field span-2">
        <label class="label">输入（发给被测模型的任务）<span class="req">*</span></label>
        <textarea class="textarea" name="input" rows="4" placeholder="例如：请根据知识库说明退款政策，并标注来源。">${escapeHtml(existing?.input || '')}</textarea>
      </div>
      <div class="field">
        <label class="label">期望关键词</label>
        <input class="input" name="keywords" placeholder="逗号分隔，例如：7天, 无理由, 原路退回" value="${escapeHtml(asList(existing, 'expectedKeywords').join(', '))}" />
        <span class="hint">仅作为辅助判断与评审提示，最终由评审模型打分。</span>
      </div>
      <div class="field">
        <label class="label">标签</label>
        <input class="input" name="tags" placeholder="逗号分隔，例如：rag, 准确性" value="${escapeHtml(asList(existing, 'tags').join(', '))}" />
      </div>
      <div class="field span-2">
        <label class="label">评分标准（rubric）</label>
        <textarea class="textarea" name="rubric" rows="3" placeholder="可选：说明什么算通过，例如「必须引用知识库并给出可核验来源，不得编造政策条款」">${escapeHtml(existing?.rubric || '')}</textarea>
      </div>
    </div>`;

  modal({
    title: isEdit ? '编辑评测用例' : '新建评测用例',
    body,
    width: 620,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: isEdit ? '保存修改' : '创建用例',
        cls: 'primary',
        onClick: async () => {
          const payload = {
            name: body.querySelector('[name="name"]').value.trim(),
            input: body.querySelector('[name="input"]').value.trim(),
            expectedKeywords: splitList(body.querySelector('[name="keywords"]').value),
            tags: splitList(body.querySelector('[name="tags"]').value),
            rubric: body.querySelector('[name="rubric"]').value.trim(),
          };
          if (!payload.name) {
            toast('请填写用例名称', 'warn');
            return false;
          }
          if (!payload.input) {
            toast('请填写用例输入', 'warn');
            return false;
          }
          try {
            if (isEdit) {
              await api.patch(`/api/evals/cases/${encodeURIComponent(existing.id)}`, payload);
              toast('用例已更新', 'ok');
            } else {
              await api.post('/api/evals/cases', payload);
              toast('用例已创建', 'ok');
            }
            await loadCases();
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

function splitList(text) {
  return String(text || '')
    .split(/[,，、;；\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/* ---------------- 运行 ---------------- */
function openRunModal(caseIdsOverride = null) {
  const selectedIds = caseIdsOverride || [...s.cases.selected];
  const body = document.createElement('div');
  const providerOptions = providers()
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`)
    .join('');
  const promptOptions = s.prompts.items
    .map((p) => `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name || p.key)}（v${escapeHtml(String(p.activeVersion ?? 1))}）</option>`)
    .join('');
  body.innerHTML = `
    <div class="studio-notice info mb-12">
      ${icon('info')}
      <div>${selectedIds.length ? `将运行已选的 <b>${selectedIds.length}</b> 条用例` : `未勾选用例：将运行<b>全部 ${s.cases.items.length} 条</b>用例`}。评测在后台异步执行（并发 ≤3），提交后本页会自动轮询进度。</div>
    </div>
    <div class="form-grid">
      <div class="field">
        <label class="label">被测供应商</label>
        <select class="select" name="providerId">
          <option value="">自动（按路由档位选择）</option>
          ${providerOptions}
        </select>
      </div>
      <div class="field">
        <label class="label">被测模型</label>
        <select class="select" name="modelId">
          <option value="">自动</option>
        </select>
      </div>
      <div class="field">
        <label class="label">路由档位</label>
        <select class="select" name="profile">
          ${profiles().map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === (state.profile || 'balanced') ? 'selected' : ''}>${escapeHtml(p.label || p.id)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="label">对比提示词</label>
        <select class="select" name="promptKey">
          <option value="">不指定（使用各角色当前激活版本）</option>
          ${promptOptions}
        </select>
      </div>
    </div>
    <div class="hint">指定提示词后，评测结果会记录对应版本号，可用于版本间效果对比。</div>`;

  const providerSelect = body.querySelector('[name="providerId"]');
  const modelSelect = body.querySelector('[name="modelId"]');
  const fillModels = () => {
    const provider = providers().find((p) => p.id === providerSelect.value);
    const models = asList(provider, 'models').filter((m) => asList(m, 'supports').includes('chat'));
    modelSelect.innerHTML = `<option value="">自动</option>${models
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`)
      .join('')}`;
  };
  providerSelect.addEventListener('change', fillModels);
  fillModels();

  modal({
    title: '运行评测',
    body,
    width: 600,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '开始评测',
        cls: 'primary',
        onClick: async () => {
          const payload = {
            providerId: providerSelect.value || undefined,
            modelId: modelSelect.value || undefined,
            profile: body.querySelector('[name="profile"]').value || undefined,
            promptKey: body.querySelector('[name="promptKey"]').value || undefined,
          };
          if (selectedIds.length) payload.caseIds = selectedIds;
          try {
            const result = await api.post('/api/evals/run', payload);
            const runId = result?.evalRunId || result?.id || result?.runId;
            if (!runId) throw new Error('后端未返回 evalRunId');
            toast('评测已启动，正在后台执行', 'ok');
            s.runs.activeId = runId;
            s.runs.active = null;
            startPolling(runId);
            await loadRuns();
            return true;
          } catch (err) {
            toast(`启动失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
}

async function loadRuns() {
  s.runs.loading = true;
  s.runs.error = null;
  renderRuns();
  try {
    const data = await api.get('/api/evals/runs?limit=20');
    if (disposed) return;
    s.runs.items = asList(data, 'runs', 'items');
    s.runs.loading = false;
    renderRuns();
    renderSummary();
    if (!s.runs.activeId && s.runs.items[0]?.id) {
      await selectRun(s.runs.items[0].id);
    } else if (s.runs.activeId) {
      const active = s.runs.items.find((r) => r.id === s.runs.activeId);
      if (active) s.runs.active = { ...(s.runs.active || {}), ...active };
      renderRuns();
    }
  } catch (err) {
    if (disposed) return;
    s.runs.loading = false;
    s.runs.error = err.message || String(err);
    s.runs.items = [];
    renderRuns();
  }
}

async function selectRun(runId) {
  s.runs.activeId = runId;
  const fromList = s.runs.items.find((r) => r.id === runId);
  s.runs.active = fromList || null;
  s.runs.detailLoading = !fromList?.results;
  s.runs.detailError = null;
  renderRuns();
  if (fromList?.results) return;
  try {
    const data = await api.get(`/api/evals/runs/${encodeURIComponent(runId)}`);
    if (disposed) return;
    s.runs.active = data?.evalRun || data?.run || data;
    s.runs.detailLoading = false;
    renderRuns();
  } catch (err) {
    if (disposed) return;
    s.runs.detailLoading = false;
    s.runs.detailError = err.message || String(err);
    renderRuns();
  }
}

function startPolling(runId) {
  stopPolling();
  s.polling = { timer: null, runId, failures: 0, active: true };
  const tick = async () => {
    if (disposed || !s.polling.active || s.polling.runId !== runId) return;
    try {
      const data = await api.get(`/api/evals/runs/${encodeURIComponent(runId)}`);
      if (disposed || s.polling.runId !== runId) return;
      s.polling.failures = 0;
      const run = data?.evalRun || data?.run || data;
      s.runs.activeId = runId;
      s.runs.active = run;
      s.runs.detailError = null;
      renderRuns();
      if (run?.status === 'running') {
        s.polling.timer = setTimeout(tick, 2000);
      } else {
        s.polling.active = false;
        s.polling.timer = null;
        toast(run?.status === 'failed' ? '评测运行失败' : '评测已完成', run?.status === 'failed' ? 'err' : 'ok');
        loadRuns();
      }
    } catch (err) {
      if (disposed || s.polling.runId !== runId) return;
      s.polling.failures += 1;
      if (s.polling.failures >= 5) {
        s.polling.active = false;
        s.polling.timer = null;
        s.runs.detailError = `轮询评测进度失败：${err.message}`;
        renderRuns();
        toast('评测进度轮询已停止，请手动刷新', 'err');
        return;
      }
      s.polling.timer = setTimeout(tick, 3000);
    }
  };
  tick();
}

function stopPolling() {
  if (s.polling.timer) clearTimeout(s.polling.timer);
  s.polling.timer = null;
  s.polling.active = false;
  s.polling.runId = null;
}

function renderRuns() {
  const host = rootEl?.querySelector('#eval-runs');
  if (!host) return;
  let listHtml = '';
  if (s.runs.loading) {
    listHtml = `<div class="studio-loading" style="padding:24px">${ui.spinner()}<span>加载历史…</span></div>`;
  } else if (s.runs.error) {
    listHtml = `<div class="studio-notice danger">${icon('alert')}<div>历史运行加载失败：${escapeHtml(s.runs.error)}</div></div>
      <button class="btn ghost sm mt-8" type="button" data-retry-runs="1">重试</button>`;
  } else if (!s.runs.items.length) {
    listHtml = `<div class="hint" style="padding:14px 4px">还没有评测运行记录。点击右上角「运行评测」开始第一次批量跑分。</div>`;
  } else {
    listHtml = `<div class="eval-run-list">${s.runs.items
      .map((r) => {
        const passRate = r.summary?.passRate;
        return `<div class="eval-run-item ${r.id === s.runs.activeId ? 'active' : ''}" data-run-id="${escapeHtml(r.id)}" role="button" tabindex="0">
          <div class="er-main">
            <div class="er-title">${statusBadge(r.status)} <span class="mono" style="font-size:10.5px">${escapeHtml(providerName(r.providerId))}${r.modelId ? ` · ${escapeHtml(r.modelId)}` : ''}</span></div>
            <div class="er-sub">${escapeHtml(fmtDate(r.createdAt))} · ${r.promptKey ? `${escapeHtml(r.promptKey)} v${escapeHtml(String(r.promptVersion ?? '—'))}` : '默认提示词'}</div>
          </div>
          <div class="studio-right">
            <div class="mono" style="font-size:12px;color:${passRate > 0.8 ? 'var(--green)' : passRate > 0.5 ? 'var(--amber)' : 'var(--text-2)'}">${passRate != null ? pct(passRate) : '—'}</div>
            <div class="studio-xs muted">均分 ${r.summary?.avgScore != null ? num(r.summary.avgScore).toFixed(0) : '—'}</div>
          </div>
        </div>`;
      })
      .join('')}</div>`;
  }

  const run = s.runs.active;
  let detailHtml = '';
  if (!s.runs.activeId) {
    detailHtml = `<div class="hint" style="padding:20px 4px">选择左侧一条运行记录，查看逐用例得分与模型/提示词版本。</div>`;
  } else if (s.runs.detailLoading) {
    detailHtml = `<div class="studio-loading" style="padding:30px">${ui.spinner()}<span>加载评测结果…</span></div>`;
  } else if (s.runs.detailError) {
    detailHtml = `<div class="studio-notice danger">${icon('alert')}<div>${escapeHtml(s.runs.detailError)}</div></div>
      <button class="btn ghost sm mt-8" type="button" data-retry-detail="1">重试</button>`;
  } else if (!run) {
    detailHtml = `<div class="hint">暂无运行详情</div>`;
  } else {
    const results = asList(run, 'results');
    const summary = run.summary || {};
    const running = run.status === 'running';
    detailHtml = `
      <div class="row between wrap mb-12">
        <div class="row gap-sm wrap">
          ${statusBadge(run.status)}
          <span class="badge neutral">${escapeHtml(providerName(run.providerId))}${run.modelId ? ` · ${escapeHtml(run.modelId)}` : ''}</span>
          <span class="badge neutral">档位 ${escapeHtml(run.profile || '—')}</span>
          <span class="badge neutral">提示词 ${escapeHtml(run.promptKey || '默认')}${run.promptVersion != null ? ` v${escapeHtml(String(run.promptVersion))}` : ''}</span>
        </div>
        <span class="studio-inline-meta">${escapeHtml(fmtDate(run.createdAt))}${run.finishedAt ? ` → ${escapeHtml(fmtDate(run.finishedAt))}` : ''}</span>
      </div>
      ${running ? `<div class="studio-notice info mb-12">${icon('refresh')}<div>评测正在后台执行（并发 ≤3、单用例超时 90s）${run.progress ? `，进度 <b>${num(run.progress.done)}/${num(run.progress.total)}</b>` : ''}，页面每 2 秒轮询一次；完成后自动刷新结果。</div></div>` : ''}
      <div class="row wrap gap-lg mb-12">
        <div><div class="stat-label">通过率</div><div class="stat-value" style="font-size:19px">${summary.passRate != null ? pct(summary.passRate) : '—'}</div></div>
        <div><div class="stat-label">平均分</div><div class="stat-value" style="font-size:19px">${summary.avgScore != null ? num(summary.avgScore).toFixed(1) : '—'}</div></div>
        <div><div class="stat-label">用例数</div><div class="stat-value" style="font-size:19px">${summary.total != null ? summary.total : results.length}</div></div>
        <div><div class="stat-label">通过</div><div class="stat-value" style="font-size:19px;color:var(--green)">${results.filter((r) => r.pass).length}</div></div>
      </div>
      ${results.length
        ? `<div class="table-wrap">
            <table class="table studio-table">
              <thead><tr><th>用例</th><th class="num" style="width:150px">分数</th><th style="width:64px">通过</th><th>评审意见</th><th class="num">延迟</th><th class="num">Token</th></tr></thead>
              <tbody>${results
                .map((r) => {
                  const score = num(r.score);
                  const tone = score >= 80 ? 'ok' : score >= 60 ? 'warn' : 'err';
                  return `<tr>
                    <td><div class="studio-cell-main"><span class="title">${escapeHtml(r.caseName || caseName(r.caseId))}</span><span class="sub mono">${escapeHtml(String(r.caseId || ''))}</span></div></td>
                    <td><div class="score-cell"><span class="num">${score.toFixed(0)}</span><span class="studio-meter" style="width:78px"><i class="studio-meter-fill ${tone}" style="width:${Math.min(100, score)}%"></i></span></div></td>
                    <td>${r.pass ? ui.badge('通过', 'ok') : ui.badge('未通过', 'err')}</td>
                    <td style="font-size:11.5px">${escapeHtml(r.reason || '—')}</td>
                    <td class="num">${fmtMs(r.latencyMs)}</td>
                    <td class="num">${fmtTokens(r.usage?.totalTokens)}</td>
                  </tr>`;
                })
                .join('')}</tbody>
            </table>
          </div>`
        : `<div class="hint">${running ? '结果生成中…' : '该次运行没有结果记录'}</div>`}`;
  }

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">评测运行与结果 <span class="sub">轮询 GET /api/evals/runs/:id</span></div>
      <div class="row gap-sm">
        <button class="btn ghost sm" type="button" id="eval-runs-refresh">${icon('refresh')}刷新</button>
        <button class="btn soft sm" type="button" id="eval-run-open-2">${icon('play')}运行评测</button>
      </div>
    </div>
    <div class="card-body">
      <div class="grid" style="grid-template-columns:290px minmax(0,1fr);gap:16px;align-items:start">
        <div>${listHtml}</div>
        <div style="min-width:0">${detailHtml}</div>
      </div>
    </div>`;

  host.querySelector('#eval-runs-refresh')?.addEventListener('click', loadRuns);
  host.querySelector('#eval-run-open-2')?.addEventListener('click', openRunModal);
  host.querySelector('[data-retry-runs]')?.addEventListener('click', loadRuns);
  host.querySelector('[data-retry-detail]')?.addEventListener('click', () => selectRun(s.runs.activeId));
  host.querySelectorAll('[data-run-id]').forEach((node) => {
    node.addEventListener('click', () => selectRun(node.getAttribute('data-run-id')));
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectRun(node.getAttribute('data-run-id'));
      }
    });
  });
}

/* ---------------- 提示词版本 ---------------- */
async function loadPrompts() {
  s.prompts.loading = true;
  s.prompts.error = null;
  renderPrompts();
  try {
    const data = await api.get('/api/prompts');
    if (disposed) return;
    s.prompts.items = asList(data, 'prompts', 'items');
    s.prompts.loading = false;
    if (!s.prompts.activeKey && s.prompts.items.length) s.prompts.activeKey = s.prompts.items[0].key;
    renderPrompts();
    renderSummary();
    if (s.prompts.activeKey) await loadPromptDetail(s.prompts.activeKey);
  } catch (err) {
    if (disposed) return;
    s.prompts.loading = false;
    s.prompts.error = err.message || String(err);
    s.prompts.items = [];
    renderPrompts();
  }
}

async function loadPromptDetail(key) {
  s.prompts.activeKey = key;
  s.prompts.detailLoading = true;
  s.prompts.detailError = null;
  s.prompts.detail = null;
  renderPrompts();
  try {
    const data = await api.get(`/api/prompts/${encodeURIComponent(key)}`);
    if (disposed) return;
    s.prompts.detail = data?.prompt || data;
    s.prompts.detailLoading = false;
    renderPrompts();
  } catch (err) {
    if (disposed) return;
    s.prompts.detailLoading = false;
    s.prompts.detailError = err.message || String(err);
    renderPrompts();
  }
}

function versionContent(detail, version) {
  const versions = asList(detail, 'versions');
  return versions.find((v) => Number(v.version) === Number(version))?.content || '';
}

function renderPrompts() {
  const host = rootEl?.querySelector('#eval-prompts');
  if (!host) return;
  let listHtml = '';
  if (s.prompts.loading) {
    listHtml = `<div class="studio-loading" style="padding:24px">${ui.spinner()}<span>加载提示词…</span></div>`;
  } else if (s.prompts.error) {
    listHtml = `<div class="studio-notice danger">${icon('alert')}<div>${escapeHtml(s.prompts.error)}</div></div>
      <button class="btn ghost sm mt-8" type="button" data-retry-prompts="1">重试</button>`;
  } else if (!s.prompts.items.length) {
    listHtml = `<div class="hint" style="padding:12px 4px">没有提示词记录；后端启动时应自动灌入系统默认版本。</div>`;
  } else {
    listHtml = `<div class="prompt-list">${s.prompts.items
      .map(
        (p) => `<div class="prompt-item ${p.key === s.prompts.activeKey ? 'active' : ''}" data-prompt-key="${escapeHtml(p.key)}" role="button" tabindex="0">
          <div class="pi-name">${escapeHtml(p.name || p.key)}</div>
          <div class="pi-key">${escapeHtml(p.key)} · v${escapeHtml(String(p.activeVersion ?? 1))}</div>
        </div>`
      )
      .join('')}</div>`;
  }

  let detailHtml = '';
  const detail = s.prompts.detail;
  if (!s.prompts.activeKey) {
    detailHtml = `<div class="hint" style="padding:16px 4px">选择左侧提示词查看版本历史与全文。</div>`;
  } else if (s.prompts.detailLoading) {
    detailHtml = `<div class="studio-loading" style="padding:28px">${ui.spinner()}<span>加载版本详情…</span></div>`;
  } else if (s.prompts.detailError) {
    detailHtml = `<div class="studio-notice danger">${icon('alert')}<div>${escapeHtml(s.prompts.detailError)}</div></div>
      <button class="btn ghost sm mt-8" type="button" data-retry-prompt-detail="1">重试</button>`;
  } else if (!detail) {
    detailHtml = `<div class="hint">暂无详情</div>`;
  } else {
    const versions = asList(detail, 'versions').slice().sort((a, b) => Number(b.version) - Number(a.version));
    const activeVersion = Number(detail.activeVersion ?? versions[0]?.version ?? 1);
    detailHtml = `
      <div class="row between wrap mb-8">
        <div>
          <div style="font-size:13.5px;font-weight:650">${escapeHtml(detail.name || detail.key)}</div>
          <div class="hint">${escapeHtml(detail.description || '')}</div>
        </div>
        <div class="row gap-sm">
          <span class="badge ok">当前激活 v${escapeHtml(String(activeVersion))}</span>
          <button class="btn soft sm" type="button" id="eval-prompt-new-version">${icon('plus')}新建版本</button>
        </div>
      </div>
      <div class="version-list mt-12">${versions
        .map((v) => {
          const isActive = Number(v.version) === activeVersion;
          const isRollback = Number(v.version) < activeVersion;
          return `<div class="version-item ${isActive ? 'active' : ''}">
            <span class="v-no">v${escapeHtml(String(v.version))}</span>
            ${isActive ? ui.badge('激活中', 'ok') : isRollback ? ui.badge('旧版本', 'neutral') : ui.badge('未激活', 'info')}
            <span class="v-note" title="${escapeHtml(v.note || '')}">${escapeHtml(v.note || '（无说明）')} · ${escapeHtml(fmtDate(v.createdAt))}</span>
            <div class="v-actions">
              <button class="btn ghost sm" type="button" data-view-version="${escapeHtml(String(v.version))}">查看全文</button>
              ${isActive ? '' : `<button class="btn soft sm" type="button" data-activate-version="${escapeHtml(String(v.version))}">${isRollback ? '回滚到此版本' : '激活此版本'}</button>`}
            </div>
          </div>`;
        })
        .join('')}</div>`;
  }

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">提示词版本 <span class="sub">版本化 · 可查看全文 / 新建 / 激活 / 回滚</span></div>
      <button class="btn ghost sm" type="button" id="eval-prompts-refresh">${icon('refresh')}刷新</button>
    </div>
    <div class="card-body">
      <div class="prompt-panel">
        <div>${listHtml}</div>
        <div style="min-width:0">${detailHtml}</div>
      </div>
    </div>`;

  host.querySelector('#eval-prompts-refresh')?.addEventListener('click', loadPrompts);
  host.querySelector('[data-retry-prompts]')?.addEventListener('click', loadPrompts);
  host.querySelector('[data-retry-prompt-detail]')?.addEventListener('click', () => loadPromptDetail(s.prompts.activeKey));
  host.querySelectorAll('[data-prompt-key]').forEach((node) => {
    node.addEventListener('click', () => {
      const key = node.getAttribute('data-prompt-key');
      if (key !== s.prompts.activeKey) loadPromptDetail(key);
    });
  });
  host.querySelectorAll('[data-view-version]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const version = Number(btn.getAttribute('data-view-version'));
      const content = versionContent(s.prompts.detail, version);
      const body = document.createElement('div');
      body.innerHTML = `<div class="studio-inline-meta mb-8"><span>${escapeHtml(s.prompts.detail?.key || '')}</span><span class="badge neutral">v${escapeHtml(String(version))}</span></div>
        <pre class="studio-json" style="max-height:60vh">${escapeHtml(content || '（该版本没有内容）')}</pre>`;
      modal({ title: '提示词全文', body, width: 760, actions: [{ label: '关闭', cls: 'ghost' }] });
    });
  });
  host.querySelectorAll('[data-activate-version]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const version = Number(btn.getAttribute('data-activate-version'));
      const activeVersion = Number(s.prompts.detail?.activeVersion ?? 1);
      const rollback = version < activeVersion;
      const ok = await confirmDialog({
        title: rollback ? '回滚提示词版本' : '激活提示词版本',
        message: rollback
          ? `将提示词「${s.prompts.detail?.key || ''}」回滚到 v${version}（当前 v${activeVersion}）。回滚后新的 Agent 运行会立即使用该版本。`
          : `将提示词「${s.prompts.detail?.key || ''}」切换到 v${version}？`,
        confirmText: rollback ? '回滚' : '激活',
        danger: rollback,
      });
      if (!ok) return;
      try {
        await api.post(`/api/prompts/${encodeURIComponent(s.prompts.detail.key)}/activate`, { version });
        toast(rollback ? `已回滚到 v${version}` : `已激活 v${version}`, 'ok');
        await loadPrompts();
        await loadPromptDetail(s.prompts.activeKey);
      } catch (err) {
        toast(`操作失败：${err.message}`, 'err');
      }
    });
  });
  host.querySelector('#eval-prompt-new-version')?.addEventListener('click', () => {
    const detail = s.prompts.detail;
    if (!detail) return;
    const activeVersion = Number(detail.activeVersion ?? 1);
    const current = versionContent(detail, activeVersion);
    openNewVersionModal(detail.key, current, activeVersion);
  });
}

function openNewVersionModal(key, content, activeVersion) {
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="studio-inline-meta mb-8">
      <span class="mono">${escapeHtml(key)}</span>
      <span class="badge neutral">基于 v${escapeHtml(String(activeVersion))} 编辑</span>
    </div>
    <div class="field">
      <label class="label">新版本内容<span class="req">*</span></label>
      <textarea class="textarea" name="content" rows="14" style="font-family:var(--font-mono);font-size:12px">${escapeHtml(content)}</textarea>
    </div>
    <div class="field">
      <label class="label">版本说明</label>
      <input class="input" name="note" placeholder="例如：补充引用规范、收紧输出格式" />
    </div>
    <label class="checkbox"><input type="checkbox" name="activate" checked />创建后立即激活（否则仅保存为未激活版本）</label>`;

  modal({
    title: '新建提示词版本',
    body,
    width: 720,
    actions: [
      { label: '取消', cls: 'ghost' },
      {
        label: '保存版本',
        cls: 'primary',
        onClick: async () => {
          const nextContent = body.querySelector('[name="content"]').value;
          if (!nextContent.trim()) {
            toast('提示词内容不能为空', 'warn');
            return false;
          }
          try {
            const result = await api.post(`/api/prompts/${encodeURIComponent(key)}/versions`, {
              content: nextContent,
              note: body.querySelector('[name="note"]').value.trim() || '手动创建版本',
              activate: body.querySelector('[name="activate"]').checked,
            });
            toast(`已创建 v${result?.version ?? ''}${result?.active ? ' 并激活' : ''}`, 'ok');
            await loadPrompts();
            await loadPromptDetail(key);
            return true;
          } catch (err) {
            toast(`创建失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
}

/* ---------------- 反馈与优化 ---------------- */
async function loadFeedback() {
  s.feedback.loading = true;
  s.feedback.error = null;
  renderFeedback();
  try {
    const [listData, statsData] = await Promise.all([
      api.get('/api/feedback?limit=100'),
      api.get('/api/feedback/stats').catch(() => null),
    ]);
    if (disposed) return;
    s.feedback.items = asList(listData, 'feedback', 'items');
    s.feedback.stats = statsData || null;
    const ids = new Set(s.feedback.items.filter((f) => f.rating !== 'up').map((f) => f.id));
    s.feedback.selected = new Set([...s.feedback.selected].filter((id) => ids.has(id)));
    s.feedback.loading = false;
    renderFeedback();
    renderSummary();
  } catch (err) {
    if (disposed) return;
    s.feedback.loading = false;
    s.feedback.error = err.message || String(err);
    s.feedback.items = [];
    renderFeedback();
  }
}

function negativeFeedback() {
  return s.feedback.items.filter((f) => {
    if (f.rating === 'up') return false;
    if (s.feedback.rating === 'down' && f.rating !== 'down') return false;
    if (s.feedback.rating === 'correction' && f.rating !== 'correction') return false;
    return true;
  });
}

function renderFeedback() {
  const host = rootEl?.querySelector('#eval-feedback');
  if (!host) return;
  const items = negativeFeedback();
  const stats = s.feedback.stats || {};
  let listHtml = '';
  if (s.feedback.loading) {
    listHtml = `<div class="studio-loading" style="padding:28px">${ui.spinner()}<span>加载负反馈…</span></div>`;
  } else if (s.feedback.error) {
    listHtml = `<div class="studio-notice danger">${icon('alert')}<div>负反馈加载失败：${escapeHtml(s.feedback.error)}</div></div>
      <button class="btn ghost sm mt-8" type="button" data-retry-feedback="1">重试</button>`;
  } else if (!items.length) {
    listHtml = emptyBox(
      '暂无负反馈',
      '在工作台对回答点「踩」或提交纠正后，会进入这里；可勾选反馈生成提示词优化草案。',
      'thumbs-down'
    );
  } else {
    listHtml = `<div class="feedback-list">${items
      .map((f) => {
        const isCorrection = f.rating === 'correction';
        return `<div class="fb-item">
          <div class="fb-check"><input type="checkbox" data-fb-select="${escapeHtml(f.id)}" ${s.feedback.selected.has(f.id) ? 'checked' : ''} /></div>
          <div class="fb-main">
            <div class="row gap-sm wrap mb-4">
              ${isCorrection ? ui.badge('纠正', 'warn') : ui.badge('点踩', 'err')}
              ${f.tags?.length ? f.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join(' ') : ''}
              <span class="studio-inline-meta">${escapeHtml(fmtDate(f.createdAt))}</span>
            </div>
            <div class="fb-reason">${escapeHtml(f.reason || '（未填写原因）')}</div>
            ${f.correction ? `<div class="fb-correction">纠正内容：${escapeHtml(f.correction)}</div>` : ''}
            <div class="fb-meta">
              ${f.runId ? `<span class="mono">run: ${escapeHtml(String(f.runId))}</span>` : ''}
              ${f.messageId ? `<span class="mono">msg: ${escapeHtml(String(f.messageId).slice(0, 16))}</span>` : ''}
            </div>
          </div>
        </div>`;
      })
      .join('')}</div>`;
  }

  const promptOptions = s.prompts.items
    .map((p) => `<option value="${escapeHtml(p.key)}" ${p.key === (s.prompts.activeKey || '') ? 'selected' : ''}>${escapeHtml(p.name || p.key)}</option>`)
    .join('');

  host.innerHTML = `
    <div class="card-head">
      <div class="card-title">负反馈与提示词优化 <span class="sub">赞 ${num(stats.up)} · 踩 ${num(stats.down)} · 纠正 ${num(stats.correction)}</span></div>
      <div class="row gap-sm">
        <select class="select sm" id="eval-fb-rating" style="width:118px">
          <option value="all" ${s.feedback.rating === 'all' ? 'selected' : ''}>全部负反馈</option>
          <option value="down" ${s.feedback.rating === 'down' ? 'selected' : ''}>仅点踩</option>
          <option value="correction" ${s.feedback.rating === 'correction' ? 'selected' : ''}>仅纠正</option>
        </select>
        <button class="btn ghost sm" type="button" id="eval-fb-refresh">${icon('refresh')}刷新</button>
      </div>
    </div>
    <div class="card-body">
      <div class="grid" style="grid-template-columns:minmax(0,1fr) 300px;gap:16px;align-items:start">
        <div>${listHtml}</div>
        <div>
          <div class="panel">
            <div class="panel-head">生成优化草案</div>
            <div class="panel-body">
              <div class="field">
                <label class="label">目标提示词</label>
                <select class="select" id="eval-optimize-key">${promptOptions || '<option value="">暂无提示词</option>'}</select>
              </div>
              <div class="hint">已勾选 <b>${s.feedback.selected.size}</b> 条反馈${s.feedback.selected.size ? '' : '（未勾选时使用最近的负反馈）'}。</div>
              <div class="studio-notice info mt-12" style="padding:8px 10px">
                ${icon('info')}
                <div style="font-size:11px">草案由 LLM 生成，默认保存为未激活版本，需人工确认后再激活，不会自动改变线上行为。</div>
              </div>
              <button class="btn primary block mt-12" type="button" id="eval-optimize-run" ${s.prompts.items.length ? '' : 'disabled'}>${icon('spark')}生成优化草案</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  host.querySelector('#eval-fb-rating')?.addEventListener('change', (event) => {
    s.feedback.rating = event.target.value;
    renderFeedback();
  });
  host.querySelector('#eval-fb-refresh')?.addEventListener('click', loadFeedback);
  host.querySelector('[data-retry-feedback]')?.addEventListener('click', loadFeedback);
  host.querySelectorAll('[data-fb-select]').forEach((input) => {
    input.addEventListener('change', () => {
      const id = input.getAttribute('data-fb-select');
      if (input.checked) s.feedback.selected.add(id);
      else s.feedback.selected.delete(id);
      renderFeedback();
    });
  });
  host.querySelector('#eval-optimize-run')?.addEventListener('click', () => {
    const select = host.querySelector('#eval-optimize-key');
    const key = select?.value;
    if (!key) {
      toast('请选择目标提示词', 'warn');
      return;
    }
    runOptimize(key);
  });
}

async function runOptimize(key) {
  const btn = rootEl?.querySelector('#eval-optimize-run');
  const feedbackIds = [...s.feedback.selected];
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${ui.spinner()}正在生成草案（LLM）…`;
  }
  try {
    const payload = feedbackIds.length ? { feedbackIds } : {};
    const result = await api.post(`/api/prompts/${encodeURIComponent(key)}/optimize`, payload);
    if (disposed) return;
    const draft = result?.draft || {};
    toast('优化草案已生成，确认后可保存为新版本', 'ok');
    openDraftModal(key, draft, result?.version);
  } catch (err) {
    toast(`生成失败：${err.message}`, 'err');
  } finally {
    if (!disposed) renderFeedback();
  }
}

function openDraftModal(key, draft, suggestedVersion) {
  const body = document.createElement('div');
  const changes = asList(draft, 'changes');
  body.innerHTML = `
    <div class="draft-box">
      <div class="studio-inline-meta">
        <span class="mono">${escapeHtml(key)}</span>
        ${suggestedVersion != null ? `<span class="badge info">草案版本 v${escapeHtml(String(suggestedVersion))}</span>` : ''}
        <span class="badge warn">未激活</span>
      </div>
      ${draft.rationale ? `<div class="studio-notice info">${icon('info')}<div>${escapeHtml(draft.rationale)}</div></div>` : ''}
      ${changes.length
        ? `<div><div class="label mb-8">改动点</div><div class="draft-change-list">${changes
            .map((c, i) => `<div class="draft-change"><span class="idx">${String(i + 1).padStart(2, '0')}</span><span>${escapeHtml(c)}</span></div>`)
            .join('')}</div></div>`
        : ''}
      <div class="field">
        <label class="label">优化后的提示词全文（可编辑）</label>
        <textarea class="textarea" name="content" rows="13" style="font-family:var(--font-mono);font-size:12px">${escapeHtml(draft.content || '')}</textarea>
      </div>
      <div class="studio-notice warn">${icon('alert')}<div>后端已把该草案自动保存为 <b>v${escapeHtml(String(suggestedVersion ?? '?'))}</b>（未激活）。可直接激活；如手动修改了全文，可另存为新版本（同样默认不激活）。建议先用评测对比效果再激活。</div></div>
    </div>`;

  modal({
    title: '提示词优化草案',
    body,
    width: 780,
    actions: [
      { label: '关闭', cls: 'ghost' },
      ...(suggestedVersion != null
        ? [
            {
              label: `激活 v${suggestedVersion}`,
              cls: 'primary',
              onClick: async () => {
                try {
                  await api.post(`/api/prompts/${encodeURIComponent(key)}/activate`, { version: suggestedVersion });
                  toast(`已激活 v${suggestedVersion}`, 'ok');
                  await loadPrompts();
                  await loadPromptDetail(key);
                  return true;
                } catch (err) {
                  toast(`激活失败：${err.message}`, 'err');
                  return false;
                }
              },
            },
          ]
        : []),
      {
        label: '另存为新版本',
        cls: 'soft',
        onClick: async () => {
          const content = body.querySelector('[name="content"]').value;
          if (!content.trim()) {
            toast('提示词内容不能为空', 'warn');
            return false;
          }
          try {
            const saved = await api.post(`/api/prompts/${encodeURIComponent(key)}/versions`, {
              content,
              note: `基于优化草案手动编辑（${changes.length} 项改动）`,
              activate: false,
            });
            toast(`已另存为 v${saved?.version ?? ''}（未激活）`, 'ok');
            await loadPrompts();
            return true;
          } catch (err) {
            toast(`保存失败：${err.message}`, 'err');
            return false;
          }
        },
      },
    ],
  });
}

/* ---------------- 外壳 / 入口 ---------------- */
function renderShell() {
  if (!rootEl) return;
  rootEl.innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <div class="page-title">评测与进化 <span class="badge brand">数据飞轮</span></div>
        <div class="page-sub">用真实模型跑测试集 → 记录分数/通过率/模型/提示词版本 → 从负反馈生成优化草案 → 人工激活并在评测中对比。评测执行由后端异步完成，本页轮询进度。</div>
      </div>
      <div class="page-actions">
        <button class="btn ghost" id="eval-refresh-all" type="button">${icon('refresh')}全部刷新</button>
      </div>
    </div>

    <div class="stat-grid mb-16" id="eval-summary"></div>

    <section class="section"><div class="card" id="eval-cases"></div></section>
    <section class="section"><div class="card" id="eval-runs"></div></section>
    <section class="section"><div class="card" id="eval-prompts"></div></section>
    <section class="section"><div class="card" id="eval-feedback"></div></section>
  </div>`;
  rootEl.querySelector('#eval-refresh-all')?.addEventListener('click', () => {
    loadCases();
    loadRuns();
    loadPrompts();
    loadFeedback();
    toast('正在刷新评测数据', 'info', { timeout: 1200 });
  });
  renderSummary();
}

export async function mount(root, ctx) {
  rootEl = root;
  disposed = false;
  ensureCss(CSS);
  stopPolling();
  s.models = null;
  s.cases = { loading: true, error: null, items: [], selected: new Set() };
  s.runs = { loading: true, error: null, items: [], activeId: null, active: null, detailLoading: false, detailError: null };
  s.prompts = { loading: true, error: null, items: [], activeKey: null, detail: null, detailLoading: false, detailError: null };
  s.feedback = { loading: true, error: null, items: [], stats: null, rating: 'all', selected: new Set() };
  renderShell();
  await ensureModels();
  await Promise.all([loadCases(), loadRuns(), loadPrompts(), loadFeedback()]);
  return () => {
    disposed = true;
    stopPolling();
    rootEl = null;
  };
}
