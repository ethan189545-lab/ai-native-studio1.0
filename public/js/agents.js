/**
 * agents.js — AI 团队页（AI 控制 AI）
 *
 * 数据：GET /api/runs?mode=team&limit= 列表；GET /api/runs/:id 详情（run / team / messages / trace）
 * 入口：发起团队任务 → 跳转 #/console?mode=team&goal=…（由 console.js 读取 query 预填并切换到团队模式）
 */
import {
  api,
  state,
  ensureCss,
  escapeHtml,
  icon,
  el,
  fmt,
  md,
  ui,
  toast,
  modal,
  providerBadge,
  navigate,
} from './core.js';

const ACTIVE_STATUS = new Set(['pending', 'planning', 'running', 'executing', 'verifying', 'composing']);
const STATUS_LABEL = {
  pending: '等待启动',
  planning: '规划中',
  running: '运行中',
  executing: '执行中',
  verifying: '审查中',
  composing: '撰写中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
const STATUS_TONE = {
  pending: 'info',
  planning: 'info',
  running: 'info',
  executing: 'info',
  verifying: 'warn',
  composing: 'info',
  done: 'ok',
  failed: 'err',
  cancelled: 'warn',
};
const ROLE_LABEL = {
  researcher: '研究员',
  executor: '执行者',
  critic: '审查者',
  writer: '撰写者',
  planner: '规划者',
  supervisor: '总控',
  subagent: '子代理',
};

const P = {
  runs: [],
  selectedId: null,
  detail: null,
  detailError: null,
  detailLoading: false,
  loading: true,
  error: null,
  filter: 'all',
  alive: true,
  timer: null,
  skeleton: true,
};

const D = {};

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '进行中' },
  { id: 'done', label: '已完成' },
  { id: 'failed', label: '失败' },
];

export async function mount(root, ctx = {}) {
  ensureCss('/css/console.css');
  P.alive = true;
  P.runs = [];
  P.selectedId = null;
  P.detail = null;
  P.detailError = null;
  P.loading = true;
  P.error = null;
  P.filter = 'all';

  buildPage();
  root.replaceChildren(D.page);
  bindEvents();

  await loadRuns();
  P.skeleton = false;

  P.timer = setInterval(async () => {
    if (!P.alive) return;
    const running = P.runs.some((run) => ACTIVE_STATUS.has(String(run.status)));
    if (!running) return;
    await loadRuns({ keepSelection: true, quiet: true });
  }, 5000);

  return () => {
    P.alive = false;
    if (P.timer) clearInterval(P.timer);
    P.timer = null;
  };
}

/* ================= 结构 ================= */
function buildPage() {
  const page = el('div', { class: 'page team-page' });
  page.innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">${icon('users')} AI 团队 <span class="badge pink lg" style="margin-left:4px">AI 控制 AI</span></div>
        <div class="page-sub">总控负责拆解目标、按角色分配不同模型、并行派发子代理，再由独立审查者校验、总控汇总交付。每一次委派、每一分成本都可追溯。</div>
      </div>
      <div class="page-actions">
        <button class="btn ghost" id="team-refresh" type="button">${icon('refresh')} 刷新</button>
        <button class="btn primary" id="team-launch" type="button">${icon('spark')} 发起团队任务</button>
      </div>
    </div>
    <div class="team-stats" id="team-stats"></div>
    <div class="team-layout">
      <div class="col gap-lg">
        <div class="card">
          <div class="card-head">
            <div class="card-title">${icon('activity')} 团队运行记录 <span class="sub" id="team-count"></span></div>
            <div class="tabs" id="team-filter"></div>
          </div>
          <div class="card-body tight">
            <div class="team-list" id="team-list"></div>
          </div>
        </div>
        <div class="card team-strategy">
          <div class="card-head"><div class="card-title">${icon('layers')} AI 控制 AI 的编排策略</div></div>
          <div class="card-body">
            <div class="strategy-steps" id="team-strategy-steps"></div>
            <div class="divider"></div>
            <div class="chip-row" id="team-strategy-chips"></div>
          </div>
        </div>
      </div>
      <div class="team-detail" id="team-detail"></div>
    </div>`;

  Object.assign(D, {
    page,
    stats: page.querySelector('#team-stats'),
    count: page.querySelector('#team-count'),
    filter: page.querySelector('#team-filter'),
    list: page.querySelector('#team-list'),
    detail: page.querySelector('#team-detail'),
    refresh: page.querySelector('#team-refresh'),
    launch: page.querySelector('#team-launch'),
    strategySteps: page.querySelector('#team-strategy-steps'),
    strategyChips: page.querySelector('#team-strategy-chips'),
  });

  renderStrategy();
  renderFilter();
  renderStats();
  renderList();
  renderDetail();
}

function renderFilter() {
  if (!D.filter) return;
  D.filter.innerHTML = FILTERS.map(
    (item) => `<button class="tab ${P.filter === item.id ? 'active' : ''}" type="button" data-filter="${item.id}">${item.label}</button>`
  ).join('');
}

function renderStrategy() {
  if (!D.strategySteps) return;
  const steps = [
    ['总控拆解', 'team.supervisor 读取目标与上下文，输出带依赖关系的任务分配（最多 4 个子代理、嵌套深度 ≤ 2）。'],
    ['按角色分配模型', '关键推理步骤用强模型；检索、整理等任务用快模型；审查尽量使用不同家族的模型，避免同源盲区。'],
    ['并行执行子代理', '每个子代理拥有独立上下文与受限工具集（只读 + 可审批写入），独立运行并实时上报状态与摘要。'],
    ['独立审查', 'critic 角色对汇总前的产出做事实性、完整性、引用一致性检查，发现问题回退重写。'],
    ['汇总交付', '总控合并各子代理结论，统一口径与引用，交由撰写器输出最终回答并附带成本、耗时与置信度。'],
  ];
  D.strategySteps.innerHTML = steps
    .map(
      ([title, desc], index) => `<div class="strategy-step">
        <div class="strategy-num">${index + 1}</div>
        <div><div class="strategy-title">${escapeHtml(title)}</div><div class="strategy-desc">${escapeHtml(desc)}</div></div>
      </div>`
    )
    .join('');
  if (D.strategyChips) {
    D.strategyChips.innerHTML = [
      `子代理上限 ${state.settings?.teamMaxAgents || 4}`,
      '嵌套深度 ≤ 2',
      '高风险工具需人工审批',
      '预算与超时可中断',
      '全链路可观测',
    ]
      .map((text) => `<span class="tag">${escapeHtml(text)}</span>`)
      .join('');
  }
}

function bindEvents() {
  const on = (target, event, handler) => target?.addEventListener(event, handler);
  on(D.refresh, 'click', () => loadRuns({ keepSelection: true }));
  on(D.launch, 'click', openLaunchModal);
  on(D.filter, 'click', (event) => {
    const tab = event.target.closest('[data-filter]');
    if (!tab) return;
    P.filter = tab.dataset.filter;
    renderFilter();
    renderList();
  });
  on(D.list, 'click', (event) => {
    const card = event.target.closest('[data-run-id]');
    if (!card) return;
    const id = card.dataset.runId;
    if (!id || id === P.selectedId) return;
    P.selectedId = id;
    renderList();
    loadDetail(id);
  });
  on(D.detail, 'click', (event) => {
    const action = event.target.closest('[data-detail-action]');
    if (!action) return;
    const run = currentRun();
    if (!run) return;
    if (action.dataset.detailAction === 'console') {
      navigate(`console?mode=team&goal=${encodeURIComponent(run.input || '')}`);
    }
    if (action.dataset.detailAction === 'refresh') loadDetail(P.selectedId);
    if (action.dataset.detailAction === 'retry') loadDetail(P.selectedId);
  });
}

/* ================= 数据 ================= */
async function loadRuns({ keepSelection = false, quiet = false } = {}) {
  if (!quiet) P.loading = P.skeleton || !P.runs.length;
  try {
    const data = await api.get('/api/runs?mode=team&limit=60');
    const list = Array.isArray(data) ? data : data?.runs || data?.items || [];
    const valid = list.filter((run) => run && typeof run === 'object');
    const hasMode = valid.some((run) => typeof run.mode === 'string');
    P.runs = hasMode ? valid.filter((run) => run.mode === 'team') : valid;
    P.error = null;
  } catch (err) {
    P.error = err.message || '网络错误';
    if (!P.runs.length) P.runs = [];
  }
  P.loading = false;
  if (!keepSelection || !P.runs.some((run) => run.id === P.selectedId)) {
    P.selectedId = P.runs[0]?.id || null;
  }
  renderStats();
  renderList();
  if (P.selectedId) await loadDetail(P.selectedId);
  else {
    P.detail = null;
    renderDetail();
  }
}

async function loadDetail(id) {
  if (!id) return;
  P.detailLoading = true;
  P.detailError = null;
  renderDetail();
  try {
    const data = await api.get(`/api/runs/${encodeURIComponent(id)}`);
    if (!P.alive) return;
    P.detail = data || null;
  } catch (err) {
    if (!P.alive) return;
    P.detail = null;
    P.detailError = err.message || '详情加载失败';
  }
  P.detailLoading = false;
  renderDetail();
}

function currentRun() {
  const detail = P.detail;
  const run = detail?.run || detail;
  if (run && typeof run === 'object' && run.id) return run;
  return P.runs.find((item) => item.id === P.selectedId) || null;
}

/* ================= 统计 ================= */
function renderStats() {
  if (!D.stats) return;
  const runs = P.runs;
  const running = runs.filter((run) => ACTIVE_STATUS.has(String(run.status))).length;
  const done = runs.filter((run) => run.status === 'done').length;
  const members = runs.reduce((sum, run) => sum + (Array.isArray(run.team?.members) ? run.team.members.length : 0), 0);
  const cost = runs.reduce((sum, run) => sum + (Number(run.usage?.costUsd) || 0), 0);
  const cards = [
    { label: '团队运行', value: String(runs.length), unit: '次', icon: 'users' },
    { label: '进行中', value: String(running), unit: '次', icon: 'activity', tone: running ? 'up' : '' },
    { label: '已交付', value: String(done), unit: '次', icon: 'check' },
    { label: '累计成本', value: fmt.money(cost), unit: '', icon: 'zap' },
  ];
  D.stats.innerHTML = cards
    .map(
      (card) => `<div class="stat">
        <div class="stat-label">${icon(card.icon)} ${escapeHtml(card.label)}</div>
        <div class="stat-value">${escapeHtml(card.value)}${card.unit ? `<span class="unit">${escapeHtml(card.unit)}</span>` : ''}</div>
        <div class="stat-delta ${card.tone || ''}">${running && card.label === '进行中' ? '实时更新中' : '最近 60 次团队运行'}</div>
      </div>`
    )
    .join('');
}

/* ================= 列表 ================= */
function filteredRuns() {
  if (P.filter === 'all') return P.runs;
  if (P.filter === 'running') return P.runs.filter((run) => ACTIVE_STATUS.has(String(run.status)));
  return P.runs.filter((run) => run.status === P.filter);
}

function renderList() {
  if (!D.list) return;
  if (D.count) D.count.textContent = P.runs.length ? `共 ${P.runs.length} 次` : '';
  if (P.loading && P.skeleton) {
    D.list.innerHTML = '';
    const skeleton = el('div', { class: 'team-loading' });
    for (let i = 0; i < 3; i++) {
      const line = el('div', { class: 'card-body' });
      line.innerHTML = `${ui.skeleton('46%', 15)}<div class="mt-8">${ui.skeleton('88%', 12)}</div><div class="mt-8">${ui.skeleton('62%', 12)}</div>`;
      skeleton.appendChild(line);
    }
    D.list.appendChild(skeleton);
    return;
  }
  if (P.error && !P.runs.length) {
    D.list.innerHTML = `<div class="empty">
      <div class="empty-icon">${icon('alert')}</div>
      <div class="empty-title">团队运行加载失败</div>
      <div class="empty-desc">${escapeHtml(P.error)}</div>
      <div class="empty-actions"><button class="btn soft" type="button" data-list-retry>重试</button></div>
    </div>`;
    D.list.querySelector('[data-list-retry]')?.addEventListener('click', () => loadRuns());
    return;
  }
  const runs = filteredRuns();
  if (!runs.length) {
    D.list.innerHTML = `<div class="empty">
      <div class="empty-icon">${icon('users')}</div>
      <div class="empty-title">${P.filter === 'all' ? '还没有团队运行' : '该筛选下没有运行'}</div>
      <div class="empty-desc">${P.filter === 'all' ? '发起一个团队任务：总控会把目标拆给不同模型的子代理，并行执行后汇总交付。' : '换个筛选条件看看。'}</div>
      <div class="empty-actions"><button class="btn primary" type="button" data-list-launch>${icon('spark')} 发起团队任务</button></div>
    </div>`;
    D.list.querySelector('[data-list-launch]')?.addEventListener('click', openLaunchModal);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const run of runs) frag.appendChild(renderRunCard(run));
  D.list.replaceChildren(frag);
}

function renderRunCard(run) {
  const status = String(run.status || 'pending');
  const members = Array.isArray(run.team?.members) ? run.team.members : [];
  const card = el('div', {
    class: `team-run-card ${run.id === P.selectedId ? 'active' : ''}`,
    'data-run-id': run.id,
    role: 'button',
    tabindex: '0',
  });
  card.appendChild(el('div', { class: 'team-run-av', text: 'AI' }));
  const main = el('div', { class: 'team-run-main' });
  main.appendChild(el('div', { class: 'team-run-title', title: run.input || '', text: run.input || '（无任务目标）' }));
  const meta = el('div', { class: 'team-run-meta' });
  meta.appendChild(el('span', { class: `badge ${STATUS_TONE[status] || 'neutral'}`, text: STATUS_LABEL[status] || status }));
  meta.appendChild(el('span', { class: 'muted', text: fmt.timeAgo(run.startedAt || run.createdAt) }));
  if (run.durationMs) meta.appendChild(el('span', { class: 'muted', text: fmt.ms(run.durationMs) }));
  if (Number(run.usage?.costUsd)) meta.appendChild(el('span', { class: 'mono', text: fmt.money(run.usage.costUsd) }));
  if (Number(run.usage?.totalTokens)) meta.appendChild(el('span', { class: 'mono', text: `${fmt.tokens(run.usage.totalTokens)} tokens` }));
  main.appendChild(meta);
  if (members.length) {
    const agents = el('div', { class: 'team-run-agents' });
    for (const member of members.slice(0, 4)) {
      agents.appendChild(el('span', { class: 'tag', text: `${ROLE_LABEL[member.role] || member.role || 'agent'} · ${providerShort(member.providerId)}` }));
    }
    if (members.length > 4) agents.appendChild(el('span', { class: 'tag', text: `+${members.length - 4}` }));
    main.appendChild(agents);
  }
  card.appendChild(main);
  return card;
}

/* ================= 详情 ================= */
function renderDetail() {
  if (!D.detail) return;
  if (P.detailLoading && !P.detail) {
    D.detail.innerHTML = `<div class="card"><div class="card-head"><div class="card-title">${icon('users')} 团队详情</div></div><div class="card-body"><div class="col gap-sm">${ui.skeleton('100%', 16)}${ui.skeleton('92%', 12)}${ui.skeleton('84%', 12)}${ui.skeleton('60%', 12)}</div></div></div>`;
    return;
  }
  if (P.detailError) {
    D.detail.innerHTML = `<div class="team-detail-empty">
      <div class="muted">${escapeHtml(P.detailError)}</div>
      <div class="mt-12"><button class="btn soft sm" type="button" data-detail-action="retry">${icon('refresh')} 重试</button></div>
    </div>`;
    return;
  }
  const run = currentRun();
  if (!run) {
    D.detail.innerHTML = `<div class="team-detail-empty">
      <div class="empty-icon">${icon('users')}</div>
      <div class="empty-title">选择一个团队运行查看详情</div>
      <div class="empty-desc">左侧列表展示团队任务；点击后可查看成员分工、依赖、成本与执行时间线。</div>
      <div class="empty-actions"><button class="btn primary sm" type="button" data-detail-action="launch">${icon('spark')} 发起团队任务</button></div>
    </div>`;
    D.detail.querySelector('[data-detail-action="launch"]')?.addEventListener('click', openLaunchModal);
    return;
  }
  const status = String(run.status || 'pending');
  const members = Array.isArray(run.team?.members) ? run.team.members : Array.isArray(P.detail?.team?.members) ? P.detail.team.members : [];
  const steps = Array.isArray(run.plan?.steps) ? run.plan.steps : [];
  const messages = Array.isArray(P.detail?.messages) ? P.detail.messages : [];
  const trace = Array.isArray(P.detail?.trace) ? P.detail.trace : [];
  const assistant = [...messages].reverse().find((msg) => msg.role === 'assistant' && msg.content);

  const frag = document.createDocumentFragment();

  /* 头部信息卡 */
  const headCard = el('div', { class: 'card' });
  const head = el('div', { class: 'card-head' });
  const titleWrap = el('div', { class: 'card-title' });
  titleWrap.appendChild(el('span', { html: icon('users') }));
  titleWrap.appendChild(el('span', { text: '团队详情' }));
  titleWrap.appendChild(el('span', { class: 'sub', text: `#${String(run.id || '').slice(-8)}` }));
  head.appendChild(titleWrap);
  const actions = el('div', { class: 'row gap-sm' });
  const consoleBtn = el('button', { class: 'btn ghost sm', type: 'button', 'data-detail-action': 'console' });
  consoleBtn.innerHTML = `${icon('external')} 在工作台继续`;
  const refreshBtn = el('button', { class: 'btn ghost sm', type: 'button', 'data-detail-action': 'refresh' });
  refreshBtn.innerHTML = icon('refresh');
  actions.appendChild(consoleBtn);
  actions.appendChild(refreshBtn);
  head.appendChild(actions);
  headCard.appendChild(head);

  const body = el('div', { class: 'card-body' });
  const statusRow = el('div', { class: 'row wrap gap-sm' });
  statusRow.appendChild(el('span', { class: `badge ${STATUS_TONE[status] || 'neutral'} lg`, text: STATUS_LABEL[status] || status }));
  statusRow.appendChild(el('span', { class: 'tag', text: '模式 team' }));
  if (run.profile) statusRow.appendChild(el('span', { class: 'tag', text: `档位 ${run.profile}` }));
  if (run.durationMs) statusRow.appendChild(el('span', { class: 'tag', text: `耗时 ${fmt.ms(run.durationMs)}` }));
  if (Number(run.usage?.costUsd)) statusRow.appendChild(el('span', { class: 'tag', text: `成本 ${fmt.money(run.usage.costUsd)}` }));
  if (Number(run.usage?.totalTokens)) statusRow.appendChild(el('span', { class: 'tag', text: `${fmt.tokens(run.usage.totalTokens)} tokens` }));
  if (typeof run.confidence === 'number') statusRow.appendChild(el('span', { class: 'tag', text: `置信度 ${Math.round(run.confidence * 100)}%` }));
  body.appendChild(statusRow);

  body.appendChild(el('div', { class: 'divider' }));
  body.appendChild(el('div', { class: 'label', text: '任务目标' }));
  const goal = el('div', { class: 'md mt-4', style: { color: 'var(--text-2)' } });
  goal.innerHTML = md(run.input || '（无记录）');
  body.appendChild(goal);
  if (run.error) {
    const errorBox = el('div', { class: 'msg-error mt-12' });
    errorBox.innerHTML = `${icon('alert')}<div class="flex-1">${escapeHtml(String(run.error))}</div>`;
    body.appendChild(errorBox);
  }
  headCard.appendChild(body);
  frag.appendChild(headCard);

  /* 成员 */
  const memberCard = el('div', { class: 'card' });
  const memberHead = el('div', { class: 'card-head' });
  const memberTitle = el('div', { class: 'card-title' });
  memberTitle.appendChild(el('span', { html: icon('users') }));
  memberTitle.appendChild(el('span', { text: `子代理成员 · ${members.length}` }));
  memberHead.appendChild(memberTitle);
  memberCard.appendChild(memberHead);
  const memberBody = el('div', { class: 'card-body' });
  if (!members.length) {
    memberBody.appendChild(
      el('div', { class: 'hint', text: '该运行没有记录到子代理（可能仍在规划阶段，或运行时未启用团队模式）。' })
    );
  } else {
    const grid = el('div', { class: 'team-member-grid' });
    for (const member of members) grid.appendChild(renderMemberCard(member));
    memberBody.appendChild(grid);
  }
  memberCard.appendChild(memberBody);
  frag.appendChild(memberCard);

  /* 计划 / 依赖 */
  if (steps.length) {
    const planCard = el('div', { class: 'card' });
    const planHead = el('div', { class: 'card-head' });
    const planTitle = el('div', { class: 'card-title' });
    planTitle.appendChild(el('span', { html: icon('layers') }));
    planTitle.appendChild(el('span', { text: '计划与依赖' }));
    planHead.appendChild(planTitle);
    planCard.appendChild(planHead);
    const planBody = el('div', { class: 'card-body' });
    if (run.plan?.summary) planBody.appendChild(el('div', { class: 'plan-summary mb-12', text: run.plan.summary }));
    const timeline = el('div', { class: 'timeline' });
    for (const step of steps) {
      const item = el('div', { class: 'timeline-item' });
      const dotTone = step.status === 'done' ? 'ok' : step.status === 'failed' ? 'err' : step.status === 'running' ? 'info' : 'pending';
      item.appendChild(el('span', { class: `timeline-dot ${dotTone}` }));
      const title = el('div', { class: 'timeline-title' });
      title.appendChild(el('span', { text: `${step.id || ''} ${step.title || '步骤'}`.trim() }));
      title.appendChild(el('span', { class: 'tag', text: STATUS_LABEL[step.status] || step.status || 'pending' }));
      item.appendChild(title);
      if (step.detail) item.appendChild(el('div', { class: 'timeline-detail', text: step.detail }));
      const deps = Array.isArray(step.dependsOn) ? step.dependsOn : Array.isArray(step.deps) ? step.deps : [];
      if (deps.length) {
        const depRow = el('div', { class: 'team-plan-deps' });
        for (const dep of deps) depRow.appendChild(el('span', { class: 'tag', text: `依赖 ${dep}` }));
        item.appendChild(depRow);
      }
      if (step.result) item.appendChild(el('div', { class: 'plan-result', text: step.result }));
      timeline.appendChild(item);
    }
    planBody.appendChild(timeline);
    planCard.appendChild(planBody);
    frag.appendChild(planCard);
  }

  /* 执行时间线（trace 若存在） */
  if (trace.length) {
    const traceCard = el('div', { class: 'card' });
    const traceHead = el('div', { class: 'card-head' });
    const traceTitle = el('div', { class: 'card-title' });
    traceTitle.appendChild(el('span', { html: icon('activity') }));
    traceTitle.appendChild(el('span', { text: '执行时间线' }));
    traceHead.appendChild(traceTitle);
    traceCard.appendChild(traceHead);
    const traceBody = el('div', { class: 'card-body' });
    const timeline = el('div', { class: 'timeline' });
    for (const item of trace.slice(0, 40)) {
      const row = el('div', { class: 'timeline-item' });
      const tone = item.status === 'ok' ? 'ok' : item.status === 'error' ? 'err' : 'pending';
      row.appendChild(el('span', { class: `timeline-dot ${tone}` }));
      const title = el('div', { class: 'timeline-title' });
      title.appendChild(el('span', { text: item.name || item.kind || '事件' }));
      if (item.kind) title.appendChild(el('span', { class: 'tag', text: item.kind }));
      if (item.durationMs) title.appendChild(el('span', { class: 'tag', text: fmt.ms(item.durationMs) }));
      row.appendChild(title);
      if (item.providerId) {
        const chip = el('div', { class: 'timeline-detail' });
        chip.innerHTML = providerBadge(item.providerId, item.modelId || '');
        row.appendChild(chip);
      }
      if (item.error) row.appendChild(el('div', { class: 'timeline-detail', text: String(item.error) }));
      timeline.appendChild(row);
    }
    traceBody.appendChild(timeline);
    traceCard.appendChild(traceBody);
    frag.appendChild(traceCard);
  }

  /* 最终回答 */
  if (assistant) {
    const answerCard = el('div', { class: 'card' });
    const answerHead = el('div', { class: 'card-head' });
    const answerTitle = el('div', { class: 'card-title' });
    answerTitle.appendChild(el('span', { html: icon('chat') }));
    answerTitle.appendChild(el('span', { text: '团队最终回答' }));
    answerHead.appendChild(answerTitle);
    answerCard.appendChild(answerHead);
    const answerBody = el('div', { class: 'card-body' });
    const details = el('details');
    const summary = el('summary', { class: 'hint', style: { cursor: 'pointer' }, text: '展开完整回答' });
    details.appendChild(summary);
    const content = el('div', { class: 'md mt-8' });
    content.innerHTML = md(cleanAnswer(assistant.content));
    details.appendChild(content);
    answerBody.appendChild(el('div', { class: 'md', html: md(cleanAnswer(assistant.content).slice(0, 520)) }));
    answerBody.appendChild(details);
    answerCard.appendChild(answerBody);
    frag.appendChild(answerCard);
  }

  D.detail.replaceChildren(frag);
}

function cleanAnswer(text) {
  return String(text || '')
    .replace(/```ui[ \t]*\r?\n[\s\S]*?(```|$)/g, '')
    .replace(/```meta[ \t]*\r?\n[\s\S]*?(```|$)/g, '')
    .trim();
}

function renderMemberCard(member) {
  const status = String(member.status || 'pending');
  const card = el('div', {
    class: `agent-card ${status === 'done' || status === 'succeeded' ? 'done' : status === 'failed' || status === 'error' ? 'failed' : status === 'running' ? 'running' : ''}`,
  });
  const head = el('div', { class: 'agent-head' });
  const role = String(member.role || 'agent');
  head.appendChild(el('div', { class: 'agent-av', text: role.slice(0, 1).toUpperCase() }));
  const main = el('div', { class: 'agent-main' });
  const roleRow = el('div', { class: 'agent-role' });
  roleRow.appendChild(el('span', { text: ROLE_LABEL[role] || role }));
  roleRow.appendChild(el('span', { class: 'tag', text: role }));
  main.appendChild(roleRow);
  main.appendChild(el('div', { class: 'agent-model', text: `${providerShort(member.providerId)}${member.modelId ? ` · ${member.modelId}` : ''}` }));
  head.appendChild(main);
  const statusNode = el('span', { class: 'agent-status' });
  const tone = status === 'done' || status === 'succeeded' ? 'ok' : status === 'failed' || status === 'error' ? 'err' : 'info';
  statusNode.appendChild(el('span', { class: `dot ${tone}` }));
  statusNode.appendChild(el('span', { text: STATUS_LABEL[status] || status }));
  head.appendChild(statusNode);
  card.appendChild(head);
  if (member.task) card.appendChild(el('div', { class: 'agent-task', text: member.task }));
  const deps = Array.isArray(member.dependsOn) ? member.dependsOn : [];
  if (deps.length) {
    const depRow = el('div', { class: 'agent-deps' });
    for (const dep of deps) depRow.appendChild(el('span', { class: 'tag', text: `依赖 ${dep}` }));
    card.appendChild(depRow);
  }
  if (member.summary) card.appendChild(el('div', { class: 'agent-summary', text: member.summary }));
  const foot = el('div', { class: 'agent-foot' });
  if (member.tokens) foot.appendChild(el('span', { text: `${fmt.tokens(member.tokens)} tokens` }));
  if (member.costUsd) foot.appendChild(el('span', { text: fmt.money(member.costUsd) }));
  if (foot.childElementCount) card.appendChild(foot);
  return card;
}

function providerShort(providerId) {
  if (!providerId) return '模型待分配';
  const list = state.models?.providers || state.health?.providers || [];
  const found = list.find((provider) => provider.id === providerId);
  return found?.name || providerId;
}

/* ================= 发起团队任务 ================= */
function openLaunchModal() {
  const goal = el('textarea', {
    class: 'textarea',
    rows: '4',
    placeholder: '例如：并行分析我们产品的三个增长机会，分别给出可行性、成本与优先级建议。',
  });
  const profiles = state.models?.profiles || [
    { id: 'quality', label: '质量优先' },
    { id: 'balanced', label: '均衡' },
    { id: 'speed', label: '速度优先' },
    { id: 'cost', label: '成本优先' },
  ];
  const currentProfile = state.profile || state.settings?.routingProfile || 'balanced';
  const profileSelect = el('select', { class: 'select' });
  for (const profile of profiles) {
    profileSelect.appendChild(
      el('option', { value: profile.id, selected: profile.id === currentProfile ? 'selected' : undefined, text: profile.label || profile.id })
    );
  }
  const body = el('div', { class: 'col gap-sm' });
  body.appendChild(
    el('div', { class: 'field' }, el('label', { class: 'label' }, '团队目标', el('span', { class: 'req', text: '*' })), goal)
  );
  body.appendChild(el('div', { class: 'field' }, el('label', { class: 'label' }, '路由档位'), profileSelect));
  body.appendChild(
    el('div', { class: 'hint', text: '发起后会跳转到工作台并以团队模式运行：总控拆解 → 分配模型 → 子代理并行 → 独立审查 → 汇总交付。' })
  );
  setTimeout(() => goal.focus(), 40);
  modal({
    title: '发起团队任务',
    body,
    width: 560,
    actions: [
      { label: '取消', cls: 'ghost', onClick: () => {} },
      {
        label: '发起团队任务',
        cls: 'primary',
        onClick: async () => {
          const value = goal.value.trim();
          if (!value) {
            toast('请先填写团队目标', 'warn');
            return false;
          }
          if (profileSelect.value && profileSelect.value !== (state.profile || '')) {
            await api.patch('/api/settings', { routingProfile: profileSelect.value }).catch(() => {});
            state.profile = profileSelect.value;
          }
          navigate(`console?mode=team&goal=${encodeURIComponent(value)}`);
          return true;
        },
      },
    ],
  });
}
