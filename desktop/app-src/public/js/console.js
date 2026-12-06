/**
 * console.js — T3 主工作台（意图对话 / 流式 / 生成式 UI / 审批 / AI 团队）
 *
 * 数据全部来自真实后端：
 *   POST /api/chat           开始一次运行（异步，事件走 SSE）
 *   GET  /api/sessions       会话列表（新建 / 切换 / 重命名 / 删除）
 *   GET  /api/sessions/:id   会话消息
 *   GET  /api/runs/:id       运行详情（刷新恢复）
 *   GET  /api/runs/:id/events SSE（回放 + 实时，core.attachRun 去重）
 *   POST /api/runs/:id/approve  审批
 *   POST /api/runs/:id/cancel   停止
 *   POST /api/uploads        图片附件
 *   POST /api/feedback       反馈
 */
import {
  api,
  state,
  setState,
  toast,
  modal,
  confirmDialog,
  ensureCss,
  escapeHtml,
  icon,
  el,
  fmt,
  md,
  ui,
  attachRun,
  RUN_EVENTS,
  providerBadge,
  navigate,
} from './core.js';
import { render as renderGenUi, extractUi } from './generative-ui.js';

const LS = {
  last: 'ans.console.last',
  mode: 'ans.console.mode',
  ctx: 'ans.console.ctxOpen',
  profile: 'ans.console.profile',
};

const PHASE_LABEL = {
  planning: '正在规划任务',
  retrieving: '正在检索知识库',
  executing: '正在执行步骤',
  verifying: '正在审查答案',
  composing: '正在撰写回答',
};
const RUN_STATUS_LABEL = {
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
const ACTIVE_STATUS = new Set(['pending', 'planning', 'running', 'executing', 'verifying', 'composing']);
const ROLE_LABEL = {
  researcher: '研究员',
  executor: '执行者',
  critic: '审查者',
  writer: '撰写者',
  planner: '规划者',
  supervisor: '总控',
  subagent: '子代理',
};
const RISK_LABEL = { read: '只读', low: '低风险', medium: '中风险', high: '高风险' };
const RISK_TONE = { read: 'neutral', low: 'ok', medium: 'warn', high: 'err' };
const SCOPE_LABEL = { global: '全局', task: '任务', session: '会话' };
const GUARD_LABEL = { prompt_injection: '提示注入', redaction: '敏感信息', policy: '策略拦截' };

const FALLBACK_PROFILES = [
  { id: 'quality', label: '质量优先' },
  { id: 'balanced', label: '均衡' },
  { id: 'speed', label: '速度优先' },
  { id: 'cost', label: '成本优先' },
];

const EXAMPLE_GOALS = [
  {
    icon: 'globe',
    title: '调研 2026 年 AI Agent 产品趋势',
    desc: '联网检索 + 对比表格 + 生成式图表',
    goal: '帮我调研 2026 年 AI Agent 产品趋势，输出对比表格与关键结论（附引用来源）。',
  },
  {
    icon: 'file',
    title: '写一份新品发布 PPT 大纲与讲稿',
    desc: '规划 → 撰写 → 自检，直接产出可用内容',
    goal: '为「AI Native Studio 1.0 发布」写一份 10 页 PPT 大纲，并为每页配一段讲稿。',
  },
  {
    icon: 'book',
    title: '总结知识库里模型路由的资料',
    desc: '私有知识检索，答案带引用编号',
    goal: '检索知识库里关于「模型路由与降级策略」的文档，总结成 5 条要点并标注引用。',
  },
  {
    icon: 'users',
    team: true,
    title: '让 AI 团队分析三个增长机会',
    desc: 'AI 控制 AI：多模型并行，自动汇总',
    goal: '组织 AI 团队并行分析我们产品的三个增长机会，给出优先级与执行建议。',
  },
];

/* ================= 状态 ================= */
const S = {
  alive: false,
  sessions: [],
  sessionsError: null,
  sessionId: null,
  sessionTitle: '',
  messages: [],
  busy: false,
  runId: null,
  runStatus: null,
  phase: null,
  statusLabel: '',
  runStartedAt: null,
  runDurationMs: null,
  runError: null,
  reconnecting: false,
  plan: null,
  steps: [],
  tools: [],
  approvals: [],
  members: [],
  agentMap: new Map(),
  citations: [],
  memories: [],
  guard: [],
  routeLog: [],
  stream: null,
  streamClose: null,
  attachments: [],
  mode: 'single',
  profile: 'balanced',
  ctxOpen: true,
  composing: false,
  chatError: null,
  feedback: {},
  recognition: null,
  autoScroll: true,
  lastRenderAt: 0,
};

const D = {};

function q(sel, root = D.ws) {
  return root ? root.querySelector(sel) : null;
}

function localId(prefix = 'm') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function readJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* localStorage 不可用时静默 */
  }
}

/* ================= 页面挂载 ================= */
export async function mount(root, ctx = {}) {
  ensureCss('/css/console.css');
  S.alive = true;
  const ac = new AbortController();
  const signal = ac.signal;

  buildShell();
  root.replaceChildren(D.ws);
  const ticker = setInterval(() => {
    if (!S.alive) return;
    updateElapsedLabels();
  }, 1000);

  bindEvents(signal);
  setupVoice();
  renderProfileSelect();
  applyCtxState(readJson(LS.ctx, null));
  S.mode = readJson(LS.mode, 'single') === 'team' ? 'team' : 'single';
  applyMode();
  renderMessages();
  renderCtx();
  updateComposer();

  /* 页面参数：agents / devices 等页面通过 #/console?goal=…&mode=team 跳转进来 */
  const query = ctx.query;
  const queryGoal = query?.get?.('goal') || '';
  const queryMode = query?.get?.('mode');
  if (queryMode === 'team' || queryMode === 'single') S.mode = queryMode;
  if (S.mode === 'team') {
    D.teamToggle.checked = true;
  }
  applyMode();
  if (queryGoal) setComposerText(queryGoal);

  /* 会话 + 最近运行恢复 */
  const last = readJson(LS.last, null) || {};
  if (last.sessionId) renderLoading('正在恢复上次会话…');
  await loadSessions();
  if (last.sessionId && S.alive) {
    try {
      await loadSession(last.sessionId, { quiet: true });
    } catch (err) {
      S.chatError = { title: '会话加载失败', message: err.message || '无法读取该会话的消息', retry: () => loadSession(last.sessionId) };
      renderMessages();
    }
  }
  if (S.alive && last.runId) await maybeResumeRun(last.runId, { quiet: true });
  if (S.alive && !S.chatError && !S.messages.length) renderMessages();
  if (queryGoal) {
    D.ta.focus();
    D.ta.setSelectionRange?.(D.ta.value.length, D.ta.value.length);
  }

  if (S.mode === 'team') applyMode();
  updateConvTitle();

  return cleanup;

  /* ---------- 清理 ---------- */
  function cleanup() {
    S.alive = false;
    closeRunStream();
    clearInterval(ticker);
    try {
      ac.abort();
    } catch {
      /* noop */
    }
    try {
      S.recognition?.abort?.();
    } catch {
      /* noop */
    }
    S.recognition = null;
    for (const att of S.attachments) {
      if (att.preview) URL.revokeObjectURL?.(att.preview);
    }
    S.attachments = [];
    if (S.stream?.timer) clearTimeout(S.stream.timer);
    if (teamDepsTimer) {
      clearTimeout(teamDepsTimer);
      teamDepsTimer = null;
    }
  }
}

/* ================= 骨架 ================= */
function buildShell() {
  const ws = el('div', { class: 'ws', id: 'ws' });
  ws.innerHTML = `
    <div class="ws-top">
      <div class="ws-top-left">
        <div class="conv-wrap" id="conv-wrap">
          <button class="conv-switch" id="conv-switch" type="button" title="切换会话" aria-haspopup="listbox" aria-expanded="false">
            <span class="conv-ic">${icon('chat')}</span>
            <span class="conv-title" id="conv-title">新会话</span>
            <span class="conv-caret">${icon('chevron-down')}</span>
          </button>
          <div class="conv-menu" id="conv-menu" hidden>
            <div class="conv-menu-head">
              <span>会话 · 最近</span>
              <button class="icon-btn" id="conv-new" type="button" title="新建会话">${icon('plus')}</button>
            </div>
            <div class="conv-list" id="conv-list"></div>
          </div>
        </div>
        <button class="icon-btn" id="btn-new" type="button" title="新建会话（Ctrl+K）">${icon('plus')}</button>
        <span class="ws-mode-chip" id="mode-chip" hidden>${icon('users')} 团队模式</span>
      </div>
      <div class="ws-top-right">
        <label class="switch ws-team-switch" title="团队模式：AI 控制 AI，总控拆解任务并派发给多个子代理">
          <input type="checkbox" id="team-toggle" />
          <span class="track"></span>
          <span class="ws-team-badge">${icon('users')} 团队模式</span>
        </label>
        <button class="icon-btn" id="btn-ctx" type="button" title="显示 / 隐藏上下文栏">${icon('menu')}</button>
      </div>
    </div>
    <div class="ws-body" id="ws-body">
      <section class="chat-col">
        <div class="chat-scroll" id="chat-scroll">
          <div class="chat-inner" id="chat-inner"></div>
          <button class="jump-bottom" id="jump-bottom" type="button" hidden>${icon('chevron-down')} 回到底部</button>
        </div>
        <div class="composer-wrap">
          <div class="approval-banner" id="approval-banner" hidden></div>
          <div class="composer" id="composer">
            <div class="attach-strip" id="attach-strip" hidden></div>
            <textarea class="composer-ta" id="composer-ta" rows="1" placeholder="说出你的目标，例如：帮我调研 AI Agent 产品趋势，并输出对比表格" aria-label="输入目标"></textarea>
            <div class="composer-bar">
              <div class="cmp-left">
                <button class="cmp-btn" id="btn-attach" type="button" title="添加图片附件">${icon('paperclip')}</button>
                <input type="file" id="file-input" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden />
                <button class="cmp-btn" id="btn-mic" type="button" title="语音输入" hidden>${icon('mic')}</button>
                <button class="cmp-team" id="cmp-team" type="button" title="团队模式：AI 控制 AI">
                  ${icon('users')}<span>团队</span>
                </button>
                <select class="select sm cmp-profile" id="cmp-profile" title="路由档位" aria-label="路由档位"></select>
              </div>
              <div class="cmp-right">
                <span class="cmp-hint" id="cmp-hint">Enter 发送 · Shift+Enter 换行</span>
                <button class="send-btn" id="btn-send" type="button" title="发送">${icon('send')}</button>
              </div>
            </div>
          </div>
          <div class="composer-foot">AI 可能出错，请核对重要信息 · 高风险操作需你审批 · <span class="kbd">Enter</span> 发送 / <span class="kbd">Shift+Enter</span> 换行</div>
        </div>
      </section>
      <aside class="ctx-col" id="ctx-col" aria-label="运行上下文">
        <div class="ctx-head">
          <div class="ctx-head-left"><span class="dot ctx-live" id="ctx-live"></span><span>运行上下文</span></div>
          <div class="ctx-head-actions">
            <button class="icon-btn" id="ctx-close" type="button" title="收起上下文栏">${icon('x')}</button>
          </div>
        </div>
        <div class="ctx-body" id="ctx-body"></div>
      </aside>
      <div class="ctx-backdrop" id="ctx-backdrop" hidden></div>
    </div>`;

  Object.assign(D, {
    ws,
    convWrap: q('#conv-wrap', ws),
    convSwitch: q('#conv-switch', ws),
    convTitle: q('#conv-title', ws),
    convMenu: q('#conv-menu', ws),
    convList: q('#conv-list', ws),
    convNew: q('#conv-new', ws),
    btnNew: q('#btn-new', ws),
    modeChip: q('#mode-chip', ws),
    teamToggle: q('#team-toggle', ws),
    btnCtx: q('#btn-ctx', ws),
    chatScroll: q('#chat-scroll', ws),
    chatInner: q('#chat-inner', ws),
    jumpBottom: q('#jump-bottom', ws),
    approvalBanner: q('#approval-banner', ws),
    composer: q('#composer', ws),
    attachStrip: q('#attach-strip', ws),
    ta: q('#composer-ta', ws),
    btnAttach: q('#btn-attach', ws),
    fileInput: q('#file-input', ws),
    btnMic: q('#btn-mic', ws),
    cmpTeam: q('#cmp-team', ws),
    profileSel: q('#cmp-profile', ws),
    btnSend: q('#btn-send', ws),
    cmpHint: q('#cmp-hint', ws),
    ctxCol: q('#ctx-col', ws),
    ctxBody: q('#ctx-body', ws),
    ctxClose: q('#ctx-close', ws),
    ctxLive: q('#ctx-live', ws),
    ctxBackdrop: q('#ctx-backdrop', ws),
  });
}

/* ================= 事件绑定 ================= */
function bindEvents(signal) {
  const on = (target, event, handler, opts = {}) => target?.addEventListener(event, handler, { signal, ...opts });

  on(D.convSwitch, 'click', (event) => {
    event.stopPropagation();
    toggleConvMenu();
  });
  on(document, 'pointerdown', (event) => {
    if (!D.convMenu.hidden && !D.convWrap.contains(event.target)) toggleConvMenu(false);
  });
  on(document, 'keydown', (event) => {
    if (event.key === 'Escape') toggleConvMenu(false);
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'k') {
      event.preventDefault();
      newSession();
    }
  });
  on(D.convNew, 'click', () => newSession());
  on(D.btnNew, 'click', () => newSession());
  on(D.convList, 'click', onConvListClick);
  on(D.teamToggle, 'change', () => setMode(D.teamToggle.checked ? 'team' : 'single'));
  on(D.cmpTeam, 'click', () => setMode(S.mode === 'team' ? 'single' : 'team'));
  on(D.btnCtx, 'click', () => toggleCtx());
  on(D.ctxClose, 'click', () => toggleCtx(false));
  on(D.ctxBackdrop, 'click', () => toggleCtx(false));
  on(D.btnSend, 'click', () => {
    if (S.busy) cancelRun();
    else sendMessage();
  });
  on(D.ta, 'keydown', onComposerKeydown);
  on(D.ta, 'compositionstart', () => {
    S.composing = true;
  });
  on(D.ta, 'compositionend', () => {
    S.composing = false;
  });
  on(D.ta, 'input', () => {
    autosize();
    updateComposer();
  });
  on(D.btnAttach, 'click', () => D.fileInput.click());
  on(D.fileInput, 'change', (event) => {
    handleFilePicked(event.target.files);
    event.target.value = '';
  });
  on(D.btnMic, 'click', toggleVoice);
  on(D.profileSel, 'change', onProfileChange);
  on(D.chatScroll, 'scroll', onChatScroll, { passive: true });
  on(D.jumpBottom, 'click', () => scrollBottom(true));
  on(D.chatInner, 'click', onChatInnerClick);
  on(D.ctxBody, 'click', onApprovalClick);
  on(D.approvalBanner, 'click', onApprovalClick);
  on(window, 'resize', onWindowResize);
}

/* ================= 顶部：模式 / 上下文栏 / 路由档位 ================= */
function setMode(mode) {
  const next = mode === 'team' ? 'team' : 'single';
  const changed = S.mode !== next;
  S.mode = next;
  writeJson(LS.mode, next);
  applyMode();
  if (changed) {
    toast(
      next === 'team' ? '已开启团队模式：总控会拆解目标，派发给多个子代理协同完成' : '已切回单 Agent 模式',
      'info',
      { timeout: 2600 }
    );
  }
}

function applyMode() {
  if (!D.ws) return;
  if (D.teamToggle) D.teamToggle.checked = S.mode === 'team';
  if (D.modeChip) D.modeChip.hidden = S.mode !== 'team';
  D.cmpTeam?.classList.toggle('on', S.mode === 'team');
  D.composer?.classList.toggle('team-on', S.mode === 'team');
  renderCtx();
}

function applyCtxState(saved) {
  // 移动端默认收起（避免遮挡对话）；桌面端按上次用户偏好
  S.ctxOpen = window.innerWidth <= 1080 ? false : typeof saved === 'boolean' ? saved : true;
  D.ws.classList.toggle('ctx-collapsed', !S.ctxOpen);
  D.btnCtx?.classList.toggle('active', S.ctxOpen);
  updateCtxBackdrop();
}

function toggleCtx(open, { persist = true } = {}) {
  S.ctxOpen = typeof open === 'boolean' ? open : !S.ctxOpen;
  D.ws.classList.toggle('ctx-collapsed', !S.ctxOpen);
  D.btnCtx?.classList.toggle('active', S.ctxOpen);
  if (persist) writeJson(LS.ctx, S.ctxOpen);
  updateCtxBackdrop();
}

function updateCtxBackdrop() {
  if (!D.ctxBackdrop) return;
  const mobile = window.innerWidth <= 1080;
  D.ctxBackdrop.hidden = !(mobile && S.ctxOpen);
}

let lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1440;
function onWindowResize() {
  const width = window.innerWidth;
  const wasDesktop = lastViewportWidth > 1080;
  const isMobile = width <= 1080;
  lastViewportWidth = width;
  // 从桌面宽度收窄到移动端时自动收起上下文栏，避免遮挡对话（不持久化，回到桌面仍按用户偏好）
  if (wasDesktop && isMobile && S.ctxOpen) {
    toggleCtx(false, { persist: false });
    return;
  }
  updateCtxBackdrop();
}

/* ================= 路由档位 ================= */
function profilesList() {
  const list = state.models?.profiles;
  if (Array.isArray(list) && list.length) return list.map((p) => ({ id: p.id, label: p.label || p.name || p.id }));
  return FALLBACK_PROFILES;
}

function renderProfileSelect() {
  if (!D.profileSel) return;
  const saved = readJson(LS.profile, null);
  const current = saved || state.profile || state.settings?.routingProfile || 'balanced';
  S.profile = current;
  const list = profilesList();
  D.profileSel.innerHTML = list
    .map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === current ? 'selected' : ''}>${escapeHtml(p.label)}</option>`)
    .join('');
  if (!list.some((p) => p.id === current) && list[0]) {
    S.profile = list[0].id;
    D.profileSel.value = list[0].id;
  }
}

function onProfileChange() {
  const value = D.profileSel.value;
  S.profile = value;
  writeJson(LS.profile, value);
  setState({ profile: value });
  const globalSel = document.getElementById('profile-select');
  if (globalSel && globalSel.value !== value) globalSel.value = value;
  api.patch('/api/settings', { routingProfile: value }).catch(() => {
    /* 平台层未就绪时不影响本次发送时显式携带 profile */
  });
}

/* ================= 会话菜单 ================= */
function toggleConvMenu(open) {
  if (!D.convMenu) return;
  const next = typeof open === 'boolean' ? open : D.convMenu.hidden;
  D.convMenu.hidden = !next;
  D.convSwitch?.classList.toggle('open', next);
  D.convSwitch?.setAttribute('aria-expanded', String(next));
  if (next) {
    renderConvList();
    D.convMenu.scrollTop = 0;
  }
}

function renderConvList() {
  if (!D.convList) return;
  if (S.sessionsError) {
    D.convList.innerHTML = `<div class="conv-empty">会话列表加载失败<br /><span class="mono" style="font-size:10px">${escapeHtml(String(S.sessionsError).slice(0, 120))}</span><div><button class="btn sm ghost" type="button" data-conv-retry>重试</button></div></div>`;
    return;
  }
  if (!S.sessions.length) {
    D.convList.innerHTML = '<div class="conv-empty">还没有历史会话<br />说出第一个目标，会话就会出现在这里</div>';
    return;
  }
  D.convList.innerHTML = S.sessions
    .map((session) => {
      const title = session.title || '未命名会话';
      const count = Number(session.messageCount) || 0;
      return `<div class="conv-item ${session.id === S.sessionId ? 'active' : ''}" role="button" tabindex="0" data-sid="${escapeHtml(session.id)}">
        <div class="conv-item-main">
          <div class="conv-item-title">${escapeHtml(title)}</div>
          <div class="conv-item-meta"><span>${escapeHtml(fmt.timeAgo(session.updatedAt || session.createdAt))}</span><span>${count} 条消息</span></div>
        </div>
        <div class="conv-item-actions">
          <button class="icon-btn" type="button" data-conv-rename title="重命名">${icon('edit')}</button>
          <button class="icon-btn danger" type="button" data-conv-delete title="删除">${icon('trash')}</button>
        </div>
      </div>`;
    })
    .join('');
}

function updateConvTitle() {
  if (!D.convTitle) return;
  const current = S.sessions.find((s) => s.id === S.sessionId);
  const title = S.sessionTitle || current?.title || '新会话';
  D.convTitle.textContent = title;
  D.convSwitch?.setAttribute('title', `当前会话：${title}`);
}

async function loadSessions() {
  try {
    const data = await api.get('/api/sessions?limit=80');
    const list = Array.isArray(data) ? data : data?.sessions || data?.items || [];
    S.sessions = list
      .filter((s) => s && typeof s === 'object' && !s.archived)
      .sort((a, b) => {
        const pa = a.pinned ? 1 : 0;
        const pb = b.pinned ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime();
      });
    S.sessionsError = null;
    const current = S.sessions.find((s) => s.id === S.sessionId);
    if (current?.title) S.sessionTitle = current.title;
  } catch (err) {
    S.sessionsError = err.message || '网络错误';
  }
  renderConvList();
  updateConvTitle();
}

async function refreshSessions() {
  await loadSessions();
}

async function loadSession(id, { quiet = false } = {}) {
  if (!id) return;
  closeRunStream();
  const data = await api.get(`/api/sessions/${encodeURIComponent(id)}`);
  const session = data?.session || data || {};
  const messages = Array.isArray(data?.messages) ? data.messages : [];
  resetSessionState();
  S.sessionId = session.id || id;
  S.sessionTitle = session.title || '未命名会话';
  S.messages = messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map(normalizeMessage);
  S.chatError = null;
  renderMessages();
  renderCtx();
  updateComposer();
  updateConvTitle();
  saveLast();
  if (session.lastRunId) {
    const resumed = await maybeResumeRun(session.lastRunId, { quiet: true });
    if (!resumed) await restoreRunSnapshot(session.lastRunId);
  } else if (!quiet) {
    renderMessages();
  }
}

/**
 * 刷新/切换会话后，用 GET /api/runs/:id 还原已结束运行的可读上下文
 * （计划步骤、工具调用、团队、引用、路由、成本），满足「刷新后还原界面」。
 */
async function restoreRunSnapshot(runId) {
  if (!runId || S.runId === runId) return;
  try {
    const data = await api.get(`/api/runs/${encodeURIComponent(runId)}`);
    const run = data?.run || data;
    if (!run || typeof run !== 'object') return;
    if (ACTIVE_STATUS.has(String(run.status))) {
      resumeRun(runId, run, data);
      return;
    }
    S.runId = run.id || runId;
    S.runStatus = run.status || 'done';
    S.runStartedAt = run.startedAt ? new Date(run.startedAt).getTime() : null;
    S.runDurationMs = Number(run.durationMs) || null;
    S.runUsage = run.usage || null;
    S.runError = run.error || null;
    S.lastRunMode = run.mode === 'team' ? 'team' : 'single';
    S.plan = run.plan ? normalizePlan(run.plan) : null;
    S.citations = Array.isArray(run.citations) ? run.citations : [];
    if (run.team && Array.isArray(run.team.members)) {
      S.members = run.team.members.map((member, index) => ({
        agentId: member.id || member.agentId || `agent-${index}`,
        role: member.role || 'subagent',
        providerId: member.providerId || '',
        modelId: member.modelId || '',
        task: member.task || '',
        status: member.status || 'done',
        summary: member.summary || '',
        tokens: Number(member.tokens) || 0,
        costUsd: Number(member.costUsd) || 0,
        dependsOn: Array.isArray(member.dependsOn) ? member.dependsOn : [],
        messages: [],
      }));
      for (const member of S.members) S.agentMap.set(member.agentId, member);
    }
    const traces = Array.isArray(data?.trace) ? data.trace : Array.isArray(data?.traces) ? data.traces : [];
    S.tools = traces
      .filter((trace) => trace && trace.kind === 'tool')
      .map((trace) => {
        let args = null;
        try {
          args = trace.meta?.args ? JSON.parse(trace.meta.args) : null;
        } catch {
          args = trace.meta?.args || null;
        }
        return {
          id: trace.id,
          name: trace.name || 'tool',
          status: trace.status === 'ok' ? 'ok' : trace.status === 'pending' ? 'running' : 'err',
          durationMs: trace.durationMs,
          summary: trace.meta?.resultPreview || trace.error || '',
          args,
          risk: 'read',
          createdAt: trace.startedAt ? new Date(trace.startedAt).getTime() : Date.now(),
        };
      });
    S.routeLog = [];
    const routeMap = { plan: run.route?.planner, execute: run.route?.executor, compose: run.route?.composer };
    for (const [purpose, route] of Object.entries(routeMap)) {
      if (route?.providerId) {
        S.routeLog.push({
          purpose,
          providerId: route.providerId,
          modelId: route.modelId,
          fallback: Boolean(route.fallback),
        });
      }
    }
    if (S.lastRunMode === 'team' && S.mode !== 'team') {
      S.mode = 'team';
      writeJson(LS.mode, 'team');
      applyMode();
    }
    renderCtx();
    updateComposer();
    updateCtxLive();
  } catch {
    /* 上下文还原失败不影响主流程 */
  }
}

function normalizeMessage(raw) {
  const msg = { ...raw };
  msg.content = typeof raw.content === 'string' ? raw.content : '';
  if (!msg.id) msg.id = localId('msg');
  if (raw.feedback && typeof raw.feedback === 'object') msg.feedback = raw.feedback.rating || null;
  else if (typeof raw.feedback === 'string') msg.feedback = raw.feedback;
  if (msg.feedback) S.feedback[msg.id] = msg.feedback;
  if (raw.confidence !== undefined && raw.confidence !== null && Number.isFinite(Number(raw.confidence))) {
    msg.confidence = Number(raw.confidence);
  }
  if (raw.meta && typeof raw.meta === 'object') {
    if (!msg.confidenceNote && raw.meta.confidenceNote) msg.confidenceNote = raw.meta.confidenceNote;
  }
  return msg;
}

async function newSession() {
  if (S.busy) {
    const ok = await confirmDialog({
      title: '新建会话',
      message: '当前任务正在运行，新建会话会先停止该任务。是否继续？',
      confirmText: '停止并新建',
      danger: true,
    });
    if (!ok) return;
    await cancelRun({ silent: true });
  }
  closeRunStream();
  resetSessionState();
  S.chatError = null;
  for (const att of S.attachments) if (att.preview) URL.revokeObjectURL?.(att.preview);
  S.attachments = [];
  renderAttachStrip();
  writeJson(LS.last, null);
  toggleConvMenu(false);
  D.ta.value = '';
  autosize();
  renderMessages();
  renderCtx();
  updateComposer();
  updateConvTitle();
  D.ta.focus();
}

async function switchSession(id) {
  if (!id || id === S.sessionId) {
    toggleConvMenu(false);
    return;
  }
  if (S.busy) {
    const ok = await confirmDialog({
      title: '切换会话',
      message: '当前任务正在运行，切换会话会先停止该任务。是否继续？',
      confirmText: '停止并切换',
      danger: true,
    });
    if (!ok) return;
    await cancelRun({ silent: true });
  }
  toggleConvMenu(false);
  try {
    await loadSession(id);
  } catch (err) {
    toast(`会话加载失败：${err.message}`, 'err');
  }
}

function onConvListClick(event) {
  const target = event.target;
  if (target.closest('[data-conv-retry]')) {
    S.sessionsError = null;
    loadSessions();
    return;
  }
  const item = target.closest('.conv-item');
  if (!item) return;
  const sid = item.dataset.sid;
  const session = S.sessions.find((s) => s.id === sid) || { id: sid, title: item.querySelector('.conv-item-title')?.textContent || '未命名会话' };
  if (target.closest('[data-conv-rename]')) {
    event.preventDefault();
    event.stopPropagation();
    renameSession(session);
    return;
  }
  if (target.closest('[data-conv-delete]')) {
    event.preventDefault();
    event.stopPropagation();
    deleteSession(session);
    return;
  }
  switchSession(sid);
}

async function renameSession(session) {
  const input = el('input', { class: 'input', value: session.title || '未命名会话', maxlength: '80', placeholder: '会话标题' });
  const body = el('div', { class: 'field' }, el('label', { class: 'label' }, '会话标题'), input);
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
  modal({
    title: '重命名会话',
    body,
    width: 460,
    actions: [
      { label: '取消', cls: 'ghost', onClick: () => {} },
      {
        label: '保存',
        cls: 'primary',
        onClick: async () => {
          const title = input.value.trim();
          if (!title) {
            toast('标题不能为空', 'warn');
            return false;
          }
          await api.patch(`/api/sessions/${encodeURIComponent(session.id)}`, { title });
          if (S.sessionId === session.id) S.sessionTitle = title;
          toast('会话已重命名', 'ok');
          await refreshSessions();
          return true;
        },
      },
    ],
  });
}

async function deleteSession(session) {
  const ok = await confirmDialog({
    title: '删除会话',
    message: `确定删除会话「${session.title || '未命名会话'}」？该会话的消息将不可恢复。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/api/sessions/${encodeURIComponent(session.id)}`);
    toast('会话已删除', 'ok');
    if (S.sessionId === session.id) {
      closeRunStream();
      resetSessionState();
      renderMessages();
      renderCtx();
      updateComposer();
      updateConvTitle();
    }
    await refreshSessions();
  } catch (err) {
    toast(`删除失败：${err.message}`, 'err');
  }
}

/* ================= Composer ================= */
function setComposerText(text) {
  if (!D.ta) return;
  D.ta.value = text;
  autosize();
  D.ta.focus();
  const len = D.ta.value.length;
  try {
    D.ta.setSelectionRange(len, len);
  } catch {
    /* noop */
  }
}

function autosize() {
  if (!D.ta) return;
  D.ta.style.height = 'auto';
  const next = Math.max(26, Math.min(D.ta.scrollHeight || 26, 200));
  D.ta.style.height = `${next}px`;
}

function onComposerKeydown(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || S.composing) return;
  event.preventDefault();
  if (S.approvals.length) {
    toast('请先批准或拒绝待审批的工具调用', 'warn');
    return;
  }
  if (S.busy) {
    toast('当前任务运行中，可点击停止后再发送', 'warn');
    return;
  }
  sendMessage();
}

function updateComposer() {
  if (!D.ta) return;
  const blocked = S.approvals.length > 0;
  const running = S.busy;
  D.ta.disabled = blocked;
  if (blocked) D.ta.placeholder = '等待人工审批：请在下方卡片或右侧上下文栏中批准 / 拒绝该工具调用';
  else if (S.mode === 'team') D.ta.placeholder = '描述目标，AI 团队会拆解任务并派发给多个子代理…';
  else if (window.innerWidth <= 640) D.ta.placeholder = '说出你的目标…';
  else D.ta.placeholder = '说出你的目标，例如：帮我调研 AI Agent 产品趋势，并输出对比表格';
  D.composer?.classList.toggle('blocked', blocked);
  D.composer?.classList.toggle('team-on', S.mode === 'team');
  if (D.btnSend) {
    D.btnSend.classList.toggle('stop', running && !blocked);
    D.btnSend.innerHTML = icon(running && !blocked ? 'stop' : 'send');
    D.btnSend.title = running && !blocked ? '停止任务' : blocked ? '请先处理审批' : '发送';
    D.btnSend.disabled = Boolean(blocked && !running);
  }
  if (D.cmpHint) D.cmpHint.textContent = running ? '任务执行中…' : 'Enter 发送 · Shift+Enter 换行';
  renderApprovalBanner();
}

function renderApprovalBanner() {
  if (!D.approvalBanner) return;
  if (!S.approvals.length) {
    D.approvalBanner.hidden = true;
    D.approvalBanner.replaceChildren();
    return;
  }
  D.approvalBanner.hidden = false;
  const frag = document.createDocumentFragment();
  frag.appendChild(renderApprovalCard(S.approvals[0], { inBanner: true }));
  if (S.approvals.length > 1) {
    frag.appendChild(el('div', { class: 'hint', text: `另有 ${S.approvals.length - 1} 个待审批请求，详见右侧上下文栏` }));
  }
  D.approvalBanner.replaceChildren(frag);
}

/* ================= 附件（图片 → base64 → /api/uploads） ================= */
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

async function handleFilePicked(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const file of files) {
    if (S.attachments.length >= MAX_ATTACHMENTS) {
      toast(`最多添加 ${MAX_ATTACHMENTS} 张图片`, 'warn');
      break;
    }
    if (!String(file.type || '').startsWith('image/')) {
      toast(`「${file.name}」不是图片，暂只支持图片附件`, 'warn');
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      toast(`「${file.name}」超过 8MB 限制`, 'warn');
      continue;
    }
    const att = {
      key: localId('att'),
      name: file.name,
      mime: file.type,
      size: file.size,
      uploading: true,
      error: null,
      preview: URL.createObjectURL(file),
      id: null,
      url: null,
      kind: 'image',
    };
    S.attachments.push(att);
    renderAttachStrip();
    try {
      const dataBase64 = await fileToBase64(file);
      const res = await api.post('/api/uploads', { name: file.name, mime: file.type, dataBase64 });
      if (!res?.id) throw new Error('上传接口未返回 id');
      att.id = res.id;
      att.url = res.url || `/uploads/${res.id}`;
      att.kind = res.kind || 'image';
    } catch (err) {
      att.error = err.message || '上传失败';
      toast(`图片上传失败：${att.error}`, 'err');
    }
    att.uploading = false;
    renderAttachStrip();
  }
  updateComposer();
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function renderAttachStrip() {
  if (!D.attachStrip) return;
  if (!S.attachments.length) {
    D.attachStrip.hidden = true;
    D.attachStrip.replaceChildren();
    return;
  }
  D.attachStrip.hidden = false;
  const frag = document.createDocumentFragment();
  for (const att of S.attachments) {
    const item = el('div', {
      class: `attach-thumb ${att.uploading ? 'uploading' : ''} ${att.error ? 'err' : ''}`,
      title: att.error ? `上传失败：${att.error}` : att.name,
    });
    if (att.preview) item.appendChild(el('img', { src: att.preview, alt: att.name || '图片' }));
    if (att.uploading) item.appendChild(el('span', { class: 'attach-spin' }));
    const remove = el('button', { class: 'attach-x', type: 'button', title: '移除图片', text: '×' });
    remove.addEventListener('click', () => removeAttachment(att));
    item.appendChild(remove);
    frag.appendChild(item);
  }
  D.attachStrip.replaceChildren(frag);
}

function removeAttachment(att) {
  S.attachments = S.attachments.filter((a) => a !== att);
  if (att.preview) URL.revokeObjectURL?.(att.preview);
  renderAttachStrip();
  updateComposer();
}

/* ================= 语音输入（Web Speech API） ================= */
function setupVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    if (D.btnMic) D.btnMic.hidden = true;
    return;
  }
  if (D.btnMic) D.btnMic.hidden = false;
}

function toggleVoice(event) {
  event?.preventDefault?.();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  if (S.recognition) {
    try {
      S.recognition.stop();
    } catch {
      /* noop */
    }
    S.recognition = null;
    D.btnMic?.classList.remove('active');
    return;
  }
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.continuous = false;
  rec.interimResults = true;
  const base = D.ta.value;
  let finalText = '';
  rec.onresult = (resultEvent) => {
    let interim = '';
    for (let i = resultEvent.resultIndex; i < resultEvent.results.length; i++) {
      const result = resultEvent.results[i];
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    D.ta.value = `${base ? base + ' ' : ''}${finalText}${interim}`;
    autosize();
    updateComposer();
  };
  rec.onerror = (speechEvent) => {
    S.recognition = null;
    D.btnMic?.classList.remove('active');
    const map = {
      'not-allowed': '麦克风权限被拒绝，请在浏览器设置中允许使用麦克风',
      'service-not-allowed': '浏览器不允许使用语音识别服务',
      'no-speech': '没有检测到语音，请重试',
      network: '语音识别网络异常，请检查网络',
      'audio-capture': '没有找到麦克风设备',
    };
    const message = map[speechEvent.error];
    if (message) toast(message, 'warn');
    else if (speechEvent.error !== 'aborted') toast(`语音识别失败：${speechEvent.error}`, 'warn');
  };
  rec.onend = () => {
    if (S.recognition === rec) S.recognition = null;
    D.btnMic?.classList.remove('active');
  };
  try {
    rec.start();
    S.recognition = rec;
    D.btnMic?.classList.add('active');
    toast('正在聆听，请说出你的目标…', 'info', { timeout: 1800 });
  } catch (err) {
    toast(`无法启动语音识别：${err.message}`, 'err');
  }
}

/* ================= 空状态 Hero ================= */
function renderHero() {
  const hero = el('div', { class: 'hero' });
  const orbit = el('div', { class: 'hero-orbit' });
  orbit.innerHTML = '<div class="hero-orb"></div><div class="hero-ring"></div><div class="hero-mark">AN</div>';
  hero.appendChild(orbit);

  const badge = el('div', { class: 'hero-badge' });
  badge.appendChild(el('span', { html: icon('spark') }));
  badge.appendChild(el('span', { text: 'AI NATIVE STUDIO' }));
  hero.appendChild(badge);
  hero.appendChild(el('h1', { class: 'hero-title', text: '原生智能工作台' }));
  const sub = el('p', { class: 'hero-sub' });
  sub.innerHTML = '说出目标，而不是点菜单 —— <strong>规划、调用工具、交付结果</strong>，全程可见、可审批、可溯源。';
  hero.appendChild(sub);

  const goals = el('div', { class: 'hero-goals' });
  for (const example of EXAMPLE_GOALS) {
    const card = el('button', { class: 'goal-card', type: 'button' });
    card.appendChild(el('span', { class: `goal-ic ${example.team ? 'team' : ''}`, html: icon(example.icon) }));
    const body = el('span', { class: 'goal-body' });
    body.appendChild(el('span', { class: 'goal-title', text: example.title }));
    body.appendChild(el('span', { class: 'goal-desc', text: example.desc }));
    card.appendChild(body);
    card.appendChild(el('span', { class: 'goal-arrow', html: icon('arrow-right') }));
    card.addEventListener('click', () => {
      if (example.team) setMode('team');
      setComposerText(example.goal);
      toast(example.team ? '已切到团队模式，目标已填入，按 Enter 发送' : '示例目标已填入，按 Enter 发送', 'info', { timeout: 2200 });
    });
    goals.appendChild(card);
  }
  hero.appendChild(goals);

  const tags = el('div', { class: 'hero-tags' });
  const providers = state.health?.providers || state.models?.providers || [];
  for (const provider of providers.slice(0, 4)) {
    const restricted = Boolean(provider.restricted);
    const hasKey = provider.hasKey !== false;
    const tag = el('span', { class: 'hero-tag', title: restricted ? '该供应商分组受限，路由会自动跳过' : hasKey ? '可用' : '未配置 Key' });
    tag.appendChild(el('span', { class: `dot ${restricted ? 'warn' : hasKey ? 'ok' : 'err'}` }));
    tag.appendChild(el('span', { text: provider.name || provider.id }));
    tags.appendChild(tag);
  }
  for (const [iconName, text] of [
    ['activity', '规划可见'],
    ['shield', '工具可批'],
    ['book', '引用可溯'],
    ['layers', '生成式 UI'],
  ]) {
    const tag = el('span', { class: 'hero-tag' });
    tag.appendChild(el('span', { html: icon(iconName) }));
    tag.appendChild(el('span', { text }));
    tags.appendChild(tag);
  }
  hero.appendChild(tags);
  return hero;
}

/* ================= 消息渲染 ================= */
function timeLabel(createdAt) {
  if (!createdAt) return '';
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const diff = Date.now() - date.getTime();
  if (diff < 0) return '刚刚';
  if (diff < 6 * 3600_000) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return fmt.timeAgo(createdAt);
}

function stripMeta(text) {
  return String(text || '')
    .replace(/```meta[ \t]*\r?\n[\s\S]*?(```|$)/g, '')
    .replace(/```meta[\s\S]*$/g, '')
    .trim();
}

function displayContent(text) {
  try {
    return extractUi(stripMeta(text)).text;
  } catch {
    return stripMeta(text);
  }
}

function streamDisplay(text) {
  let value = stripMeta(String(text || ''));
  value = value.replace(/```ui\b[\s\S]*$/g, '');
  return value.trim();
}

function normalizeRoute(route) {
  if (!route || typeof route !== 'object') return null;
  if (route.providerId) {
    return {
      providerId: route.providerId,
      modelId: route.modelId || '',
      viaFallback: Boolean(route.fallback || route.fallbackFrom || route.reason),
    };
  }
  const main = [route.executor, route.composer, route.planner].find((p) => p && p.providerId);
  if (!main) return null;
  return {
    providerId: main.providerId,
    modelId: main.modelId || '',
    viaFallback: Array.isArray(route.fallbacks) && route.fallbacks.length > 0,
  };
}

function renderMessages() {
  if (!D.chatInner) return;
  const empty = !S.messages.length && !S.busy && !S.chatError;
  D.chatInner.classList.toggle('is-empty', empty);
  const frag = document.createDocumentFragment();
  if (S.chatError) {
    frag.appendChild(renderChatError());
  } else if (empty) {
    frag.appendChild(renderHero());
  } else {
    for (const msg of S.messages) frag.appendChild(renderMessage(msg));
    if (S.busy && !S.messages.some((m) => m.role === 'assistant' && m.streaming)) frag.appendChild(renderBootingMessage());
  }
  D.chatInner.replaceChildren(frag);
  // 空状态（Hero）重置到顶部，避免内容超高时被自动滚到底部裁掉标题
  if (!S.messages.length && !S.chatError) {
    if (D.chatScroll) D.chatScroll.scrollTop = 0;
  } else if (S.autoScroll) {
    scrollBottom(true);
  }
}

function renderBootingMessage() {
  const wrap = el('div', { class: 'msg ai' });
  wrap.appendChild(el('div', { class: 'msg-av', text: 'AN' }));
  const main = el('div', { class: 'msg-main' });
  const head = el('div', { class: 'msg-head' });
  head.appendChild(el('span', { class: 'msg-name', text: 'AI 原生智能体' }));
  main.appendChild(head);
  const content = el('div', { class: 'msg-content' });
  content.appendChild(createStreamStatusNode());
  main.appendChild(content);
  wrap.appendChild(main);
  return wrap;
}

function renderChatError() {
  const box = el('div', { class: 'ws-error' });
  box.innerHTML = `<div class="ws-error-icon">${icon('alert')}</div>
    <div class="ws-error-title">${escapeHtml(S.chatError?.title || '加载失败')}</div>
    <div class="ws-error-desc">${escapeHtml(S.chatError?.message || '请稍后重试')}</div>`;
  const actions = el('div', { class: 'ws-error-actions' });
  const retry = el('button', { class: 'btn soft', type: 'button' });
  retry.innerHTML = `${icon('refresh')} 重试`;
  retry.addEventListener('click', async () => {
    const fn = S.chatError?.retry;
    S.chatError = null;
    renderMessages();
    if (fn) {
      try {
        await fn();
      } catch (err) {
        S.chatError = { title: '重试失败', message: err.message || '请稍后再试' };
        renderMessages();
      }
    }
  });
  const fresh = el('button', { class: 'btn ghost', type: 'button', text: '新建会话' });
  fresh.addEventListener('click', () => newSession());
  actions.appendChild(retry);
  actions.appendChild(fresh);
  box.appendChild(actions);
  return box;
}

function renderLoading(label = '正在加载…') {
  if (!D.chatInner) return;
  D.chatInner.classList.remove('is-empty');
  const box = el('div', { class: 'ws-loading' });
  const row = el('div', { class: 'row gap-sm muted' });
  row.innerHTML = `${ui.spinner()}<span>${escapeHtml(label)}</span>`;
  box.appendChild(row);
  const skeleton = el('div', { class: 'chat-skeleton' });
  for (let i = 0; i < 2; i++) {
    const line = el('div', { class: 'chat-skeleton-row' });
    line.appendChild(el('div', { class: 'chat-skeleton-av skeleton' }));
    const col = el('div', { class: 'col flex-1' });
    col.appendChild(el('div', { class: 'skeleton', style: { width: '42%' } }));
    col.appendChild(el('div', { class: 'skeleton', style: { width: '88%' } }));
    col.appendChild(el('div', { class: 'skeleton', style: { width: '70%' } }));
    line.appendChild(col);
    skeleton.appendChild(line);
  }
  box.appendChild(skeleton);
  D.chatInner.replaceChildren(box);
}

function renderMessage(msg) {
  return msg.role === 'user' ? renderUserMessage(msg) : renderAssistantMessage(msg);
}

function renderUserMessage(msg) {
  const wrap = el('div', { class: 'msg user', 'data-mid': msg.id });
  const main = el('div', { class: 'msg-main' });
  const bubble = el('div', { class: 'msg-bubble', text: msg.content || '' });
  const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
  if (attachments.length) {
    const grid = el('div', { class: 'msg-attaches' });
    for (const att of attachments) {
      const isImage = att.kind === 'image' || String(att.mime || '').startsWith('image/');
      if (isImage && att.url) {
        grid.appendChild(el('img', { src: att.url, alt: att.name || '图片附件', loading: 'lazy' }));
      } else {
        const fileTag = el('span', { class: 'msg-attach-file' });
        fileTag.appendChild(el('span', { html: icon('file') }));
        fileTag.appendChild(el('span', { text: att.name || att.id || '附件' }));
        grid.appendChild(fileTag);
      }
    }
    bubble.appendChild(grid);
  }
  main.appendChild(bubble);
  main.appendChild(el('div', { class: 'msg-time', text: timeLabel(msg.createdAt) }));
  wrap.appendChild(main);
  return wrap;
}

function renderReasoning(msg, text) {
  const details = el('details', { class: 'reasoning' });
  const summary = el('summary');
  summary.innerHTML = `${icon('brain')}<span>思考过程</span><span class="reasoning-more">${escapeHtml(String(text.length))} 字</span>`;
  details.appendChild(summary);
  details.appendChild(el('div', { class: 'reasoning-body', text: String(text) }));
  return details;
}

function renderMsgError(message) {
  const box = el('div', { class: 'msg-error' });
  box.appendChild(el('span', { html: icon('alert') }));
  const body = el('div', { class: 'flex-1' });
  body.appendChild(el('div', { class: 'text-sm', text: String(message) }));
  box.appendChild(body);
  return box;
}

function renderAssistantMessage(msg) {
  const wrap = el('div', { class: 'msg ai', 'data-mid': msg.id });
  wrap.appendChild(el('div', { class: 'msg-av', text: 'AN' }));
  const main = el('div', { class: 'msg-main' });

  const head = el('div', { class: 'msg-head' });
  head.appendChild(el('span', { class: 'msg-name', text: 'AI 原生智能体' }));
  if (msg.mode === 'team' || (msg.runId && S.lastRunMode === 'team')) {
    const tag = el('span', { class: 'msg-head-tag' });
    tag.innerHTML = `${icon('users')}<span>团队协作</span>`;
    head.appendChild(tag);
  }
  head.appendChild(el('span', { class: 'msg-time', text: timeLabel(msg.createdAt) }));
  main.appendChild(head);

  const reasoningText = msg.reasoning || (S.stream && S.stream.msgId === msg.id ? S.stream.reasoning : '');
  if (reasoningText) main.appendChild(renderReasoning(msg, reasoningText));

  const contentBox = el('div', { class: 'msg-content' });
  if (msg.error) contentBox.appendChild(renderMsgError(msg.error));
  const raw = msg.content || '';
  const clean = displayContent(raw);
  if (clean) {
    const mdBox = el('div', { class: 'md' });
    mdBox.innerHTML = md(clean);
    contentBox.appendChild(mdBox);
  } else if (!msg.error && !msg.streaming) {
    contentBox.appendChild(el('div', { class: 'muted text-sm', text: '（本轮没有文字内容）' }));
  }
  if (msg.streaming) {
    if (clean) contentBox.appendChild(el('span', { class: 'stream-cursor' }));
    else contentBox.appendChild(createStreamStatusNode());
  }
  main.appendChild(contentBox);

  const citations = Array.isArray(msg.citations) ? msg.citations : [];
  if (citations.length) main.appendChild(renderCitationCards(citations));

  let specs = [];
  try {
    const stripped = stripMeta(raw);
    const parsed = extractUi(stripped);
    if (Array.isArray(msg.ui)) specs = msg.ui;
    else if (msg.ui && typeof msg.ui === 'object') specs = [msg.ui];
    else specs = parsed.specs;
  } catch {
    specs = [];
  }
  for (const spec of specs) {
    try {
      main.appendChild(renderGenUi(spec, { onAction: continueWithAction }));
    } catch (err) {
      console.warn('[console] 生成式 UI 渲染失败', err);
    }
  }

  main.appendChild(renderMessageMeta(msg));
  wrap.appendChild(main);
  return wrap;
}

function renderCitationCards(items) {
  const box = el('div', { class: 'msg-cites' });
  const label = el('div', { class: 'msg-cites-label' });
  label.appendChild(el('span', { html: icon('book') }));
  label.appendChild(el('span', { text: `引用来源 · ${items.length}` }));
  box.appendChild(label);
  items.forEach((item, index) => {
    const details = el('details', { class: 'cite-card', 'data-cite-idx': String(index + 1) });
    const summary = el('summary');
    summary.appendChild(el('span', { class: 'cite-idx', text: String(index + 1) }));
    summary.appendChild(el('span', { class: 'cite-title', text: item.title || item.docTitle || `来源 ${index + 1}` }));
    if (item.score !== undefined && item.score !== null && Number.isFinite(Number(item.score))) {
      summary.appendChild(el('span', { class: 'cite-score', text: Number(item.score).toFixed(2) }));
    }
    details.appendChild(summary);
    details.appendChild(el('div', { class: 'cite-text', text: item.text || item.snippet || '（无原文预览）' }));
    box.appendChild(details);
  });
  return box;
}

function feedbackButton(msg, rating, iconName, label) {
  const active = (msg.feedback || S.feedback[msg.id]) === rating;
  const btn = el('button', { class: `msg-fb-btn ${rating} ${active ? 'active' : ''}`, type: 'button', title: label, 'data-fb': rating });
  btn.innerHTML = icon(iconName);
  return btn;
}

function renderMessageMeta(msg) {
  const meta = el('div', { class: 'msg-meta' });
  const route = normalizeRoute(msg.route);
  if (route) {
    const routeChip = el('span', { class: 'msg-chip-route' });
    routeChip.innerHTML = providerBadge(route.providerId, route.modelId);
    meta.appendChild(routeChip);
    if (route.viaFallback) {
      const fallbackChip = el('span', { class: 'msg-chip fallback', title: '主模型失败或超时后自动降级到当前模型' });
      fallbackChip.appendChild(el('span', { html: icon('refresh') }));
      fallbackChip.appendChild(el('span', { text: '已降级' }));
      meta.appendChild(fallbackChip);
    }
  }
  if (typeof msg.confidence === 'number' && Number.isFinite(msg.confidence)) {
    const value = Math.max(0, Math.min(1, msg.confidence));
    const tone = value >= 0.75 ? 'ok' : value >= 0.5 ? 'warn' : 'err';
    const chip = el('span', { class: `msg-chip conf-${tone}`, title: msg.confidenceNote || '模型自评置信度' });
    chip.appendChild(el('span', { html: icon('shield') }));
    chip.appendChild(el('span', { text: `置信度 ${Math.round(value * 100)}%` }));
    meta.appendChild(chip);
  }
  const usage = msg.usage;
  if (usage && typeof usage === 'object') {
    const prompt = Number(usage.promptTokens) || 0;
    const completion = Number(usage.completionTokens) || 0;
    const total = Number(usage.totalTokens) || prompt + completion;
    const pieces = [];
    if (total) pieces.push(`${fmt.tokens(total)} tokens`);
    if (Number(usage.costUsd)) pieces.push(fmt.money(usage.costUsd));
    if (pieces.length) {
      const chip = el('span', { class: 'msg-chip', title: `输入 ${prompt} / 输出 ${completion} tokens` });
      chip.appendChild(el('span', { html: icon('zap') }));
      chip.appendChild(el('span', { text: pieces.join(' · ') }));
      meta.appendChild(chip);
    }
  }
  const duration = Number(msg.durationMs);
  if (duration > 0) {
    const chip = el('span', { class: 'msg-chip', title: '本次运行耗时' });
    chip.appendChild(el('span', { html: icon('clock') }));
    chip.appendChild(el('span', { text: fmt.ms(duration) }));
    meta.appendChild(chip);
  }
  meta.appendChild(el('span', { class: 'msg-meta-space' }));

  const tools = el('div', { class: 'msg-tools' });
  if (!msg.streaming && msg.runId) {
    tools.appendChild(feedbackButton(msg, 'up', 'thumbs-up', '这个回答有帮助'));
    tools.appendChild(feedbackButton(msg, 'down', 'thumbs-down', '这个回答有问题'));
    const correction = el('button', { class: 'msg-fb-btn correction', type: 'button', title: '纠正回答', 'data-fb': 'correction' });
    correction.innerHTML = icon('edit');
    tools.appendChild(correction);
  }
  const copy = el('button', { class: 'msg-util-btn', type: 'button', title: '复制回答', 'data-copy-msg': msg.id });
  copy.innerHTML = icon('copy');
  tools.appendChild(copy);
  meta.appendChild(tools);
  return meta;
}

function createStreamStatusNode() {
  const status = el('div', { class: 'stream-status', 'data-stream-status': '1' });
  status.appendChild(el('span', { class: 'spinner' }));
  status.appendChild(el('span', { class: 'stream-phase', text: phaseText() }));
  const dots = el('span', { class: 'typing-dots' });
  dots.innerHTML = '<i></i><i></i><i></i>';
  status.appendChild(dots);
  status.appendChild(el('span', { class: 'stream-elapsed', 'data-stream-elapsed': '1', text: elapsedLabel(S.runStartedAt) }));
  return status;
}

function phaseText() {
  if (S.reconnecting) return '连接中断，正在重连并回放事件…';
  if (S.runError) return '任务失败';
  const label = S.statusLabel || PHASE_LABEL[S.phase] || '';
  if (label) return label;
  return S.busy ? '正在思考…' : '已完成';
}

function elapsedLabel(startedAt) {
  if (!startedAt) return '';
  const ms = Math.max(0, Date.now() - startedAt);
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function findMsgNode(id) {
  if (!D.chatInner || !id) return null;
  const nodes = D.chatInner.querySelectorAll('[data-mid]');
  for (const node of nodes) if (node.dataset.mid === id) return node;
  return null;
}

function findMessage(id) {
  return S.messages.find((m) => m.id === id) || null;
}

function refreshMessageNode(msg) {
  if (!msg) return;
  const node = findMsgNode(msg.id);
  if (!node) return;
  node.replaceWith(renderMessage(msg));
}

function replaceMsgNode(oldId, msg) {
  const node = findMsgNode(oldId);
  if (node) node.replaceWith(renderMessage(msg));
  else renderMessages();
}

/* ================= 滚动 ================= */
function onChatScroll() {
  if (!D.chatScroll) return;
  const sc = D.chatScroll;
  S.autoScroll = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140;
  if (D.jumpBottom) D.jumpBottom.hidden = S.autoScroll || !S.messages.length;
}

function scrollBottom(force = false) {
  if (!D.chatScroll) return;
  if (!force && !S.autoScroll) return;
  const sc = D.chatScroll;
  requestAnimationFrame(() => {
    try {
      sc.scrollTop = sc.scrollHeight;
    } catch {
      /* noop */
    }
  });
  if (D.jumpBottom) D.jumpBottom.hidden = true;
}

/* ================= 消息内交互：引用 / 反馈 / 复制 ================= */
function onChatInnerClick(event) {
  const target = event.target;
  const feedback = target.closest('[data-fb]');
  if (feedback) {
    event.preventDefault();
    const messageId = feedback.closest('[data-mid]')?.dataset.mid;
    const msg = findMessage(messageId);
    if (msg) sendFeedback(msg, feedback.dataset.fb);
    return;
  }
  const copyBtn = target.closest('[data-copy-msg]');
  if (copyBtn) {
    const messageId = copyBtn.closest('[data-mid]')?.dataset.mid;
    const msg = findMessage(messageId);
    if (msg) ui.copy(displayContent(msg.content || ''));
    return;
  }
  const cite = target.closest('.cite[data-cite]');
  if (cite) {
    const msgNode = cite.closest('.msg');
    const index = cite.getAttribute('data-cite');
    if (!msgNode || !index) return;
    const cards = msgNode.querySelectorAll('.cite-card');
    const card = Array.from(cards).find((c) => c.dataset.citeIdx === index);
    if (card) {
      card.open = true;
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
}

async function sendFeedback(msg, rating) {
  if (!msg || !msg.runId) {
    toast('这条消息缺少运行记录，暂时无法反馈', 'warn');
    return;
  }
  if (msg.streaming) {
    toast('回答生成中，请稍后再反馈', 'warn');
    return;
  }
  if (rating === 'correction') {
    openCorrectionModal(msg);
    return;
  }
  try {
    await api.post('/api/feedback', { runId: msg.runId, messageId: msg.id, rating });
    msg.feedback = rating;
    S.feedback[msg.id] = rating;
    refreshMessageNode(msg);
    toast(rating === 'up' ? '已记录正向反馈' : '已记录负向反馈，可在评测页查看与优化', 'ok', { timeout: 2200 });
  } catch (err) {
    toast(`反馈未提交：${err.message}`, 'err');
  }
}

function openCorrectionModal(msg) {
  const correction = el('textarea', { class: 'textarea', rows: '4', placeholder: '写出正确的回答或指正要点…' });
  const reason = el('input', { class: 'input', placeholder: '可选：为什么这个回答有问题？' });
  const body = el('div', { class: 'col' });
  body.appendChild(el('div', { class: 'field' }, el('label', { class: 'label' }, '纠正内容', el('span', { class: 'req', text: '*' })), correction));
  body.appendChild(el('div', { class: 'field' }, el('label', { class: 'label' }, '问题原因（可选）'), reason));
  body.appendChild(el('div', { class: 'hint', text: '纠正会进入负反馈箱，可用于后续提示词优化与评测。' }));
  setTimeout(() => correction.focus(), 40);
  modal({
    title: '纠正这条回答',
    body,
    width: 560,
    actions: [
      { label: '取消', cls: 'ghost', onClick: () => {} },
      {
        label: '提交纠正',
        cls: 'primary',
        onClick: async () => {
          const value = correction.value.trim();
          if (!value) {
            toast('请填写正确内容', 'warn');
            return false;
          }
          await api.post('/api/feedback', {
            runId: msg.runId,
            messageId: msg.id,
            rating: 'correction',
            correction: value,
            reason: reason.value.trim() || undefined,
          });
          msg.feedback = 'correction';
          S.feedback[msg.id] = 'correction';
          refreshMessageNode(msg);
          toast('纠正已提交，感谢反馈', 'ok');
          return true;
        },
      },
    ],
  });
}

/* ================= 生成式 UI 动作 → 继续对话 ================= */
function continueWithAction(message) {
  if (!message) return;
  if (S.busy) {
    toast('当前任务运行中，请等待本轮结束再操作', 'warn');
    return;
  }
  if (S.approvals.length) {
    toast('请先处理待审批的工具调用', 'warn');
    return;
  }
  setComposerText(String(message));
  sendMessage();
}

/* ================= 运行状态管理 ================= */
function saveLast(extra = {}) {
  writeJson(LS.last, {
    sessionId: S.sessionId,
    runId: S.busy && S.runId ? S.runId : null,
    title: S.sessionTitle,
    at: Date.now(),
    ...extra,
  });
}

function resetSessionState() {
  resetRunView();
  S.sessionId = null;
  S.sessionTitle = '';
  S.messages = [];
  S.chatError = null;
}

function resetRunView() {
  S.busy = false;
  S.runId = null;
  S.runStatus = null;
  S.phase = null;
  S.statusLabel = '';
  S.runStartedAt = null;
  S.runDurationMs = null;
  S.runError = null;
  S.errorNotified = false;
  S.reconnecting = false;
  S.plan = null;
  S.tools = [];
  S.approvals = [];
  S.members = [];
  S.agentMap = new Map();
  S.citations = [];
  S.memories = [];
  S.guard = [];
  S.routeLog = [];
  S.runUsage = null;
  S.lastRunMode = null;
  if (S.stream?.timer) clearTimeout(S.stream.timer);
  S.stream = null;
  S.streamClose = null;
}

function closeRunStream() {
  if (S.streamClose) {
    try {
      S.streamClose();
    } catch {
      /* noop */
    }
    S.streamClose = null;
  }
}

/**
 * 兼容层：core.attachRun 的契约是「payload 在 data.data 信封里」，
 * 而 T1 当前 SSE（src/routes/runs.mjs）发送的是扁平负载 { ...payload, seq, ts }。
 * core.attachRun 会把完整的扁平帧作为第二个参数传给 handler，因此这里在首参为空对象时
 * 从第二个参数还原负载；两种帧格式都能正确工作（已同步 Lead/runtime 修复根因）。
 */
function unwrapRunFrame(payload, meta) {
  if (payload && typeof payload === 'object' && Object.keys(payload).length) return payload;
  if (!meta || typeof meta !== 'object') return payload || {};
  if (meta.data && typeof meta.data === 'object') return meta.data;
  const { seq, ts, eventName, ...rest } = meta;
  return rest;
}

function wrapRunHandlers(handlers) {
  const wrapped = { onOpen: handlers.onOpen, onError: handlers.onError };
  for (const name of RUN_EVENTS) {
    const fn = handlers[name];
    if (typeof fn !== 'function') continue;
    wrapped[name] = (payload, meta) => fn(unwrapRunFrame(payload, meta), meta);
  }
  return wrapped;
}

function attachRunStream(runId) {
  if (!runId || !S.alive) return;
  closeRunStream();
  S.runId = runId;
  S.streamClose = attachRun(runId, wrapRunHandlers(createRunHandlers()));
  saveLast();
  updateCtxLive();
}

function currentStreamMsg() {
  if (!S.stream) return null;
  return S.messages.find((m) => m.id === S.stream.msgId) || null;
}

function ensureAssistantPlaceholder(runId, { reset = false } = {}) {
  let msg = S.messages.find((m) => m.role === 'assistant' && m.runId === runId);
  if (!msg) {
    msg = {
      id: `pending-${runId}`,
      role: 'assistant',
      runId,
      content: '',
      streaming: true,
      citations: [],
      createdAt: new Date().toISOString(),
      mode: S.lastRunMode === 'team' ? 'team' : undefined,
    };
    S.messages.push(msg);
  } else {
    msg.streaming = true;
    if (reset) msg.content = '';
    if (!Array.isArray(msg.citations)) msg.citations = [];
  }
  if (!S.stream || S.stream.msgId !== msg.id) {
    S.stream = { msgId: msg.id, buffer: msg.content || '', reasoning: msg.reasoning || '', timer: null, done: false };
  } else if (reset) {
    S.stream.buffer = '';
    S.stream.reasoning = '';
  }
  return msg;
}

function ensureUserMessage(input) {
  const text = String(input ?? '').trim();
  if (!text) return;
  const exists = S.messages.some((m) => m.role === 'user' && String(m.content || '').trim() === text);
  if (!exists) {
    S.messages.push({ id: localId('user'), role: 'user', content: text, attachments: [], createdAt: new Date().toISOString() });
  }
}

/* ================= 发送 / 停止 ================= */
async function sendMessage(overrideText) {
  if (!S.alive) return;
  if (S.approvals.length) {
    toast('请先批准或拒绝待审批的工具调用', 'warn');
    return;
  }
  if (S.busy) {
    toast('当前任务运行中，可点击停止后再发送', 'warn');
    return;
  }
  const text = String(overrideText !== undefined ? overrideText : D.ta.value || '').trim();
  if (!text) {
    toast('请先描述你的目标', 'warn');
    D.ta.focus();
    return;
  }
  if (S.attachments.some((att) => att.uploading)) {
    toast('图片仍在上传，请稍候', 'warn');
    return;
  }
  const attachments = S.attachments
    .filter((att) => att.id)
    .map((att) => ({ id: att.id, url: att.url, name: att.name, kind: att.kind || 'image', mime: att.mime, size: att.size }));
  const payload = { message: text, profile: S.profile, mode: S.mode };
  if (S.sessionId) payload.sessionId = S.sessionId;
  if (attachments.length) payload.attachments = attachments.map((att) => att.id);

  const userMessage = { id: localId('user'), role: 'user', content: text, attachments, createdAt: new Date().toISOString() };
  S.messages.push(userMessage);
  resetRunView();
  S.busy = true;
  S.runStatus = 'pending';
  S.runStartedAt = Date.now();
  S.lastRunMode = S.mode === 'team' ? 'team' : 'single';
  S.chatError = null;
  D.ta.value = '';
  autosize();
  for (const att of S.attachments) if (att.preview) URL.revokeObjectURL?.(att.preview);
  S.attachments = [];
  renderAttachStrip();
  updateComposer();
  renderMessages();
  renderCtx();
  scrollBottom(true);

  let res;
  try {
    res = await api.post('/api/chat', payload);
  } catch (err) {
    rollbackSend(text, attachments, err);
    return;
  }
  if (!res || !res.runId) {
    rollbackSend(text, attachments, new Error('服务未返回 runId'));
    return;
  }
  if (res.sessionId) {
    S.sessionId = String(res.sessionId);
    writeJson(LS.last, { sessionId: S.sessionId, runId: res.runId, title: S.sessionTitle, at: Date.now() });
  }
  ensureAssistantPlaceholder(res.runId, { reset: true });
  updateComposer();
  renderMessages();
  renderCtx();
  scrollBottom(true);
  attachRunStream(res.runId);
  loadSessions().catch(() => {});
}

function rollbackSend(text, attachments, err) {
  // 移除刚才乐观插入的那条用户消息
  const index = [...S.messages].reverse().findIndex((m) => m.role === 'user' && String(m.content || '').trim() === text);
  if (index >= 0) S.messages.splice(S.messages.length - 1 - index, 1);
  S.busy = false;
  S.runStatus = 'failed';
  S.runStartedAt = null;
  S.runError = err.message || '发送失败';
  if (D.ta) {
    D.ta.value = text;
    autosize();
  }
  S.attachments = attachments.map((att) => ({ ...att, uploading: false, error: null, preview: att.url || null }));
  renderAttachStrip();
  S.messages.push({
    id: localId('err'),
    role: 'assistant',
    content: '',
    error: `发送失败：${S.runError}`,
    createdAt: new Date().toISOString(),
  });
  toast(`发送失败：${S.runError}`, 'err', { timeout: 5200 });
  updateComposer();
  renderMessages();
  renderCtx();
}

async function cancelRun({ silent = false } = {}) {
  if (!S.runId) return false;
  try {
    await api.post(`/api/runs/${encodeURIComponent(S.runId)}/cancel`, {});
    if (!silent) toast('已请求停止当前任务', 'info');
    return true;
  } catch (err) {
    if (!silent) toast(`停止失败：${err.message}`, 'err');
    return false;
  }
}

/* ================= 刷新恢复运行 ================= */
async function maybeResumeRun(runId, { quiet = false } = {}) {
  if (!runId) return false;
  if (S.runId === runId && S.streamClose) return true;
  try {
    const data = await api.get(`/api/runs/${encodeURIComponent(runId)}`);
    const run = data?.run || data;
    if (!run || typeof run !== 'object') return false;
    if (!ACTIVE_STATUS.has(String(run.status))) return false;
    resumeRun(runId, run, data);
    if (!quiet) toast('已恢复运行中的任务，正在回放事件…', 'info', { timeout: 2600 });
    return true;
  } catch {
    return false;
  }
}

function resumeRun(runId, run, data) {
  closeRunStream();
  resetRunView();
  const mode = run.mode === 'team' ? 'team' : 'single';
  S.lastRunMode = mode;
  if (mode === 'team' && S.mode !== 'team') {
    S.mode = 'team';
    writeJson(LS.mode, 'team');
    applyMode();
  }
  S.busy = true;
  S.runStatus = run.status || 'running';
  S.phase = null;
  S.statusLabel = '';
  S.runStartedAt = run.startedAt ? new Date(run.startedAt).getTime() : Date.now();
  S.plan = run.plan ? normalizePlan(run.plan) : null;
  if (run.team && Array.isArray(run.team.members)) {
    S.members = run.team.members.map((member, index) => ({
      agentId: member.id || member.agentId || `agent-${index}`,
      role: member.role || 'subagent',
      providerId: member.providerId || '',
      modelId: member.modelId || '',
      task: member.task || '',
      status: member.status || 'running',
      summary: member.summary || '',
      tokens: Number(member.tokens) || 0,
      costUsd: Number(member.costUsd) || 0,
      dependsOn: Array.isArray(member.dependsOn) ? member.dependsOn : [],
      messages: [],
    }));
    for (const member of S.members) S.agentMap.set(member.agentId, member);
  }
  if (Array.isArray(run.citations)) S.citations = run.citations;
  S.runUsage = run.usage || null;
  if (run.sessionId && S.sessionId !== run.sessionId) S.sessionId = run.sessionId;
  ensureAssistantPlaceholder(runId, { reset: true });
  updateComposer();
  renderMessages();
  renderCtx();
  scrollBottom(true);
  attachRunStream(runId);
}

/* ================= SSE 事件处理 ================= */
function createRunHandlers() {
  return {
    onOpen() {
      if (!S.alive) return;
      S.reconnecting = false;
      updateStreamStatusNode();
      updateCtxLive();
    },
    onError() {
      if (!S.alive) return;
      S.reconnecting = true;
      updateStreamStatusNode();
      renderCtx();
    },
    'run.started'(d) {
      if (!d) return;
      if (d.runId) S.runId = d.runId;
      if (d.sessionId) S.sessionId = d.sessionId;
      if (d.mode === 'team') {
        S.lastRunMode = 'team';
        if (S.mode !== 'team') {
          S.mode = 'team';
          writeJson(LS.mode, 'team');
          applyMode();
        }
      } else {
        S.lastRunMode = 'single';
      }
      S.busy = true;
      S.runStatus = d.status || 'running';
      if (!S.runStartedAt) S.runStartedAt = Date.now();
      ensureUserMessage(d.input);
      ensureAssistantPlaceholder(S.runId);
      updateComposer();
      renderMessages();
      renderCtx();
      updateConvTitle();
      scrollBottom(true);
      saveLast();
    },
    status(d) {
      S.phase = d?.phase || null;
      S.statusLabel = d?.label || PHASE_LABEL[S.phase] || '';
      updateStreamStatusNode();
      renderCtx();
    },
    plan(d) {
      S.plan = normalizePlan(d);
      renderCtx();
    },
    'step.started'(d) {
      updateStep(d?.stepId, { status: 'running' });
      renderCtx();
    },
    'step.done'(d) {
      updateStep(d?.stepId, { status: d?.status || 'done', result: d?.summary || '' });
      renderCtx();
    },
    route(d) {
      if (!d) return;
      S.routeLog.push({
        purpose: d.purpose || 'call',
        providerId: d.providerId,
        modelId: d.modelId,
        fallback: Boolean(d.fallback),
        reason: d.reason || '',
      });
      if (S.routeLog.length > 24) S.routeLog.shift();
      const msg = currentStreamMsg();
      if (msg && (!msg.route || !msg.route.providerId || d.purpose === 'compose' || d.purpose === 'composer')) {
        msg.route = { providerId: d.providerId, modelId: d.modelId, viaFallback: Boolean(d.fallback) };
      }
      renderCtx();
    },
    'thinking.delta'(d) {
      if (!d?.text || !S.stream) return;
      S.stream.reasoning += String(d.text);
      const msg = currentStreamMsg();
      if (!msg) return;
      const wasEmpty = !msg.reasoning;
      msg.reasoning = S.stream.reasoning;
      if (wasEmpty) refreshStreamNode();
      else updateReasoningNode();
    },
    'tool.call'(d) {
      if (!d) return;
      S.tools.push({
        id: d.id || localId('tool'),
        name: d.name || 'tool',
        args: d.args,
        risk: d.risk || 'read',
        requiresApproval: Boolean(d.requiresApproval),
        status: 'running',
        createdAt: Date.now(),
      });
      renderCtx();
    },
    'tool.result'(d) {
      if (!d) return;
      const tool =
        S.tools.find((t) => t.id === d.id) || [...S.tools].reverse().find((t) => t.name === d.name && t.status === 'running');
      if (tool) {
        tool.status = d.ok === false ? 'err' : 'ok';
        tool.summary = d.summary || tool.summary || '';
        tool.preview = d.preview ?? tool.preview;
        tool.durationMs = d.durationMs || tool.durationMs;
      } else {
        S.tools.push({
          id: d.id || localId('tool'),
          name: d.name || 'tool',
          status: d.ok === false ? 'err' : 'ok',
          summary: d.summary || '',
          durationMs: d.durationMs,
          risk: 'read',
          createdAt: Date.now(),
        });
      }
      renderCtx();
    },
    'approval.required'(d) {
      addApproval(d);
    },
    'approval.resolved'(d) {
      if (!d) return;
      removeApproval(d.id);
      const message =
        d.decision === 'approve' ? '已批准，任务继续执行' : d.decision === 'timeout' ? '审批超时，已自动拒绝' : '已拒绝该工具调用';
      toast(message, d.decision === 'approve' ? 'ok' : 'warn');
      updateComposer();
      renderCtx();
    },
    'agent.spawn'(d) {
      if (!d) return;
      if (S.mode !== 'team') {
        S.mode = 'team';
        applyMode();
      }
      const member = {
        agentId: d.agentId || d.id || localId('agent'),
        role: d.role || 'subagent',
        providerId: d.providerId || '',
        modelId: d.modelId || '',
        task: d.task || '',
        status: 'running',
        note: '',
        summary: '',
        tokens: 0,
        costUsd: 0,
        dependsOn: Array.isArray(d.dependsOn) ? d.dependsOn : [],
        messages: [],
      };
      S.members.push(member);
      S.agentMap.set(member.agentId, member);
      renderCtx();
      scheduleTeamDepsRefresh();
    },
    'agent.status'(d) {
      const member = findMember(d?.agentId);
      if (!member) return;
      if (d.status) member.status = d.status;
      if (d.note) member.note = d.note;
      renderCtx();
    },
    'agent.message'(d) {
      const member = findMember(d?.agentId);
      if (!member || !d.text) return;
      member.messages.push(String(d.text));
      if (member.messages.length > 5) member.messages.shift();
      renderCtx();
    },
    'agent.done'(d) {
      const member = findMember(d?.agentId);
      if (!member) return;
      member.status = d.status || 'done';
      if (d.summary) member.summary = d.summary;
      if (d.tokens) member.tokens = Number(d.tokens) || member.tokens;
      if (d.costUsd) member.costUsd = Number(d.costUsd) || member.costUsd;
      renderCtx();
    },
    citations(d) {
      const items = Array.isArray(d?.items) ? d.items : [];
      S.citations = items;
      const msg = currentStreamMsg();
      if (msg) msg.citations = items;
      refreshStreamNode();
      renderCtx();
    },
    'memory.used'(d) {
      S.memories = Array.isArray(d?.items) ? d.items : [];
      renderCtx();
    },
    'guard.warning'(d) {
      if (!d) return;
      S.guard.push({ kind: d.kind || 'policy', detail: d.detail || '' });
      renderCtx();
    },
    'message.delta'(d) {
      if (!d?.text || !S.stream) return;
      S.stream.buffer += String(d.text);
      const msg = currentStreamMsg();
      if (!msg) return;
      msg.content = S.stream.buffer;
      scheduleStreamRender();
    },
    'message.done'(d) {
      finalizeMessage(d);
    },
    'run.done'(d) {
      finishRun(d?.status || 'done', d || {});
    },
    'run.error'(d) {
      handleRunError(d);
    },
  };
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const steps = Array.isArray(raw.steps)
    ? raw.steps.map((step, index) => ({
        id: step?.id || `s${index + 1}`,
        title: step?.title || `步骤 ${index + 1}`,
        detail: step?.detail || '',
        tools: Array.isArray(step?.tools) ? step.tools : [],
        status: step?.status || 'pending',
        result: step?.result || step?.summary || '',
        dependsOn: Array.isArray(step?.dependsOn) ? step.dependsOn : Array.isArray(step?.deps) ? step.deps : [],
      }))
    : [];
  return {
    summary: raw.summary || '',
    complexity: raw.complexity || '',
    needsRetrieval: Boolean(raw.needsRetrieval),
    steps,
  };
}

function updateStep(stepId, patch = {}) {
  if (!S.plan) S.plan = { summary: '', steps: [] };
  let step = S.plan.steps.find((item) => item.id === stepId);
  if (!step && stepId) {
    step = { id: stepId, title: '', detail: '', tools: [], status: 'pending', result: '' };
    S.plan.steps.push(step);
  }
  if (step) Object.assign(step, patch);
}

function findMember(agentId) {
  if (!agentId) return null;
  return S.agentMap.get(agentId) || S.members.find((m) => m.agentId === agentId) || null;
}

/**
 * agent.spawn 事件不带依赖信息（契约 §5），团队依赖持久化在 run.team.members[].dependsOn。
 * 收到成员事件后延迟拉取一次 run 详情，把依赖关系合并进右侧团队面板与计划步骤。
 */
let teamDepsTimer = null;
function scheduleTeamDepsRefresh() {
  if (teamDepsTimer) return;
  teamDepsTimer = setTimeout(async () => {
    teamDepsTimer = null;
    if (!S.alive || !S.runId) return;
    try {
      const data = await api.get(`/api/runs/${encodeURIComponent(S.runId)}`);
      const run = data?.run || data || {};
      const members = Array.isArray(run?.team?.members) ? run.team.members : [];
      for (const info of members) {
        const local = findMember(info.id || info.agentId);
        if (!local) continue;
        if (Array.isArray(info.dependsOn) && info.dependsOn.length) local.dependsOn = info.dependsOn;
        if (info.status) local.status = info.status;
        if (info.summary) local.summary = info.summary;
        if (info.tokens) local.tokens = Number(info.tokens) || local.tokens;
        if (info.costUsd) local.costUsd = Number(info.costUsd) || local.costUsd;
      }
      const steps = Array.isArray(run?.plan?.steps) ? run.plan.steps : [];
      if (S.plan) {
        for (const info of steps) {
          const local = S.plan.steps.find((step) => step.id === info.id);
          if (local && Array.isArray(info.dependsOn) && info.dependsOn.length) local.dependsOn = info.dependsOn;
        }
      }
      renderCtx();
    } catch {
      /* 依赖是增强信息，失败不影响主流程 */
    }
  }, 1200);
}

/* ================= 审批 ================= */
function addApproval(d) {
  if (!d) return;
  const approval = {
    id: d.id || d.approvalId || localId('approval'),
    runId: d.runId || S.runId,
    title: d.title || '需要人工审批',
    tool: d.tool || d.name || '',
    args: d.args,
    risk: d.risk || 'high',
    reason: d.reason || '',
    deadlineAt: Number(d.deadlineAt) || Date.now() + 120_000,
    resolving: false,
  };
  S.approvals.push(approval);
  toast(`需要人工审批：${approval.title}`, 'warn', { timeout: 6000 });
  updateComposer();
  renderCtx();
  updateElapsedLabels();
}

function removeApproval(id) {
  const before = S.approvals.length;
  S.approvals = S.approvals.filter((a) => a.id !== id);
  if (S.approvals.length !== before) {
    updateComposer();
    renderCtx();
  }
}

function onApprovalClick(event) {
  const button = event.target.closest('[data-decision]');
  if (!button) return;
  event.preventDefault();
  const card = button.closest('[data-approval-id]');
  const approval = S.approvals.find((a) => a.id === card?.dataset.approvalId);
  if (approval) respondApproval(approval, button.dataset.decision);
}

async function respondApproval(approval, decision) {
  if (!approval || approval.resolving) return;
  approval.resolving = true;
  renderApprovalBanner();
  renderCtx();
  try {
    await api.post(`/api/runs/${encodeURIComponent(approval.runId || S.runId)}/approve`, {
      approvalId: approval.id,
      decision,
    });
    toast(decision === 'approve' ? '已批准，等待运行时继续…' : '已拒绝该工具调用', decision === 'approve' ? 'ok' : 'warn');
    setTimeout(() => {
      if (S.alive && S.approvals.some((a) => a.id === approval.id)) removeApproval(approval.id);
    }, 10_000);
  } catch (err) {
    approval.resolving = false;
    toast(`审批提交失败：${err.message}`, 'err');
    renderApprovalBanner();
    renderCtx();
  }
}

/* ================= 流式渲染 ================= */
function scheduleStreamRender() {
  if (!S.stream || S.stream.timer) return;
  S.stream.timer = setTimeout(() => {
    if (!S.stream) return;
    S.stream.timer = null;
    renderStreamBody();
  }, 70);
}

function renderStreamBody() {
  const msg = currentStreamMsg();
  if (!msg || !msg.streaming) return;
  const node = findMsgNode(msg.id);
  if (!node) {
    renderMessages();
    return;
  }
  const contentBox = node.querySelector('.msg-content');
  if (!contentBox) {
    refreshStreamNode();
    return;
  }
  const text = streamDisplay(msg.content || '');
  let mdBox = contentBox.querySelector('.md');
  if (text) {
    if (!mdBox) {
      mdBox = el('div', { class: 'md' });
      contentBox.insertBefore(mdBox, contentBox.firstChild);
    }
    mdBox.innerHTML = md(text);
    contentBox.querySelector('[data-stream-status]')?.remove();
    if (!contentBox.querySelector('.stream-cursor')) contentBox.appendChild(el('span', { class: 'stream-cursor' }));
  } else if (!contentBox.querySelector('[data-stream-status]')) {
    contentBox.replaceChildren(createStreamStatusNode());
  }
  if (S.autoScroll) scrollBottom();
}

function updateStreamStatusNode() {
  const msg = currentStreamMsg();
  if (!msg) return;
  const node = findMsgNode(msg.id);
  if (!node) return;
  const phase = node.querySelector('.stream-phase');
  if (phase) phase.textContent = phaseText();
  const elapsed = node.querySelector('[data-stream-elapsed]');
  if (elapsed) elapsed.textContent = elapsedLabel(S.runStartedAt);
  updateCtxLive();
}

function updateReasoningNode() {
  const msg = currentStreamMsg();
  if (!msg) return;
  const node = findMsgNode(msg.id);
  if (!node) return;
  const body = node.querySelector('.reasoning-body');
  if (body) {
    body.textContent = S.stream?.reasoning || '';
    const more = node.querySelector('.reasoning-more');
    if (more) more.textContent = `${String((S.stream?.reasoning || '').length)} 字`;
    return;
  }
  refreshStreamNode();
}

function refreshStreamNode() {
  const msg = currentStreamMsg();
  if (!msg) return;
  const node = findMsgNode(msg.id);
  if (!node) {
    renderMessages();
    return;
  }
  node.replaceWith(renderMessage(msg));
}

function updateCtxLive() {
  if (!D.ctxLive) return;
  const tone = S.busy
    ? S.approvals.length
      ? 'warn pulse'
      : 'info pulse'
    : S.runStatus === 'done'
      ? 'ok'
      : S.runStatus === 'failed'
        ? 'err'
        : '';
  D.ctxLive.className = `dot ctx-live ${tone}`.trim();
}

/* ================= 完成 / 失败 ================= */
function finalizeMessage(d) {
  if (!d) return;
  const msg = currentStreamMsg() || S.messages.find((m) => m.role === 'assistant' && m.runId === S.runId);
  if (!msg) return;
  const oldId = msg.id;
  if (d.messageId) msg.id = String(d.messageId);
  if (typeof d.content === 'string' && d.content.trim()) msg.content = d.content;
  else if (S.stream?.buffer) msg.content = S.stream.buffer;
  msg.streaming = false;
  if (d.confidence !== undefined && d.confidence !== null && Number.isFinite(Number(d.confidence))) {
    msg.confidence = Number(d.confidence);
  }
  if (d.confidenceNote) msg.confidenceNote = String(d.confidenceNote);
  if (d.usage && typeof d.usage === 'object') msg.usage = d.usage;
  if (d.route && typeof d.route === 'object') msg.route = d.route;
  if (Array.isArray(d.citations)) msg.citations = d.citations;
  if (S.lastRunMode === 'team') msg.mode = 'team';
  if (S.stream) {
    S.stream.msgId = msg.id;
    S.stream.done = true;
  }
  replaceMsgNode(oldId, msg);
  if (S.autoScroll) scrollBottom(false);
  renderCtx();
}

function finishRun(status, data = {}) {
  const normalized = ['done', 'failed', 'cancelled'].includes(status) ? status : 'done';
  const msg = currentStreamMsg() || S.messages.find((m) => m.role === 'assistant' && m.runId === S.runId);
  if (msg) {
    const oldId = msg.id;
    msg.streaming = false;
    if (!msg.content && S.stream?.buffer) msg.content = S.stream.buffer;
    if (!msg.content && !msg.error && normalized === 'failed') {
      msg.error = S.runError || '任务执行失败，请查看上下文栏中的错误信息';
    }
    if (normalized === 'cancelled') msg.error = msg.error || '任务已被手动停止';
    if (data.usage && typeof data.usage === 'object') msg.usage = data.usage;
    if (S.lastRunMode === 'team') msg.mode = 'team';
    msg.durationMs = Number(data.durationMs) || (S.runStartedAt ? Date.now() - S.runStartedAt : undefined);
    if (S.stream) S.stream.msgId = msg.id;
    replaceMsgNode(oldId, msg);
  }
  S.busy = false;
  S.runStatus = normalized;
  S.phase = null;
  S.statusLabel = '';
  S.runDurationMs = Number(data.durationMs) || (S.runStartedAt ? Date.now() - S.runStartedAt : null);
  S.runUsage = data.usage || S.runUsage;
  S.approvals = [];
  S.errorNotified = false;
  // 团队模式：T1 在团队完成后把计划步骤统一置为 done（不再单独发 step.done），这里补齐前端状态
  if (normalized === 'done' && S.lastRunMode === 'team' && S.plan) {
    for (const step of S.plan.steps) {
      if (step.status === 'pending' || step.status === 'running') {
        step.status = 'done';
        if (!step.result) step.result = '由 AI 团队完成';
      }
    }
  }
  if (normalized === 'done') toast('任务完成', 'ok', { timeout: 2200 });
  else if (normalized === 'failed') toast(`任务失败：${S.runError || '请查看上下文栏'}`, 'err', { timeout: 5200 });
  else toast('任务已停止', 'info');
  writeJson(LS.last, { sessionId: S.sessionId, runId: null, title: S.sessionTitle, at: Date.now() });
  setTimeout(() => {
    if (S.alive) closeRunStream();
  }, 350);
  refreshSessions().catch(() => {});
  updateComposer();
  renderCtx();
  updateCtxLive();
}

function handleRunError(d) {
  S.runError = d?.message || d?.error || '运行时发生错误';
  const msg = currentStreamMsg() || S.messages.find((m) => m.role === 'assistant' && m.runId === S.runId);
  if (msg) {
    msg.error = S.runError;
    if (!msg.content) msg.streaming = false;
    replaceMsgNode(msg.id, msg);
  }
  if (!S.errorNotified) {
    S.errorNotified = true;
    toast(`运行出错：${S.runError}`, 'err', { timeout: 6000 });
  }
  S.busy = false;
  S.runStatus = 'failed';
  updateComposer();
  renderCtx();
  updateCtxLive();
  setTimeout(() => {
    if (S.alive && !S.busy && S.runStatus === 'failed') closeRunStream();
  }, 4000);
}

/* ================= 计时器 ================= */
function updateElapsedLabels() {
  const runElapsed = D.ctxBody?.querySelector('[data-run-elapsed]');
  if (runElapsed) runElapsed.textContent = runElapsedLabel();
  const streamElapsed = D.chatInner?.querySelector('[data-stream-elapsed]');
  if (streamElapsed) streamElapsed.textContent = elapsedLabel(S.runStartedAt);
  const approvals = D.ws?.querySelectorAll('[data-deadline]') || [];
  approvals.forEach((node) => {
    const deadline = Number(node.getAttribute('data-deadline'));
    if (!deadline) return;
    const remaining = deadline - Date.now();
    node.textContent = remaining > 0 ? `剩余 ${formatClock(remaining)}` : '已超时，等待运行时处理…';
  });
}

function runElapsedLabel() {
  if (S.busy && S.runStartedAt) return elapsedLabel(S.runStartedAt);
  if (S.runDurationMs) return fmt.ms(S.runDurationMs);
  return '';
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/* ================= 右侧上下文栏 ================= */
function renderCtx() {
  if (!D.ctxBody) return;
  const scrollTop = D.ctxBody.scrollTop;
  const nodes = [];
  const hasRun = Boolean(S.runId || S.plan || S.members.length || S.busy || S.approvals.length);
  if (!hasRun) {
    nodes.push(S.mode === 'team' ? teamIdleHint() : ctxEmpty());
  } else {
    if (S.approvals.length) {
      nodes.push(
        ctxSection({
          iconName: 'shield',
          title: '待审批',
          sub: `${S.approvals.length} 项`,
          highlight: true,
          body: S.approvals.map((approval) => renderApprovalCard(approval)),
        })
      );
    }
    nodes.push(runStatusSection());
    if (S.plan) nodes.push(planSection());
    if (S.members.length || S.mode === 'team') nodes.push(teamSection());
    if (S.tools.length) nodes.push(toolsSection());
    if (S.memories.length) nodes.push(memorySection());
    if (S.citations.length) nodes.push(citationsSection());
    if (S.guard.length) nodes.push(guardSection());
    if (S.routeLog.length) nodes.push(routesSection());
  }
  D.ctxBody.replaceChildren(...nodes);
  D.ctxBody.scrollTop = scrollTop;
  updateCtxLive();
  updateElapsedLabels();
  renderApprovalBanner();
}

function ctxSection({ iconName = 'info', title = '', sub = '', body = null, highlight = false }) {
  const section = el('div', { class: `ctx-sec ${highlight ? 'highlight' : ''}` });
  const head = el('div', { class: 'ctx-sec-head' });
  const titleNode = el('div', { class: 'ctx-sec-title' });
  titleNode.appendChild(el('span', { html: icon(iconName) }));
  titleNode.appendChild(el('span', { text: title }));
  head.appendChild(titleNode);
  if (sub) head.appendChild(el('span', { class: 'ctx-sec-sub', text: sub }));
  section.appendChild(head);
  const bodyNode = el('div', { class: 'ctx-sec-body' });
  const push = (value) => {
    if (!value) return;
    if (Array.isArray(value)) value.forEach((item) => item && bodyNode.appendChild(item));
    else if (value instanceof Node) bodyNode.appendChild(value);
    else bodyNode.appendChild(document.createTextNode(String(value)));
  };
  push(body);
  section.appendChild(bodyNode);
  return section;
}

function ctxEmpty() {
  const box = el('div', { class: 'ctx-empty' });
  box.innerHTML = `<div class="ctx-empty-ic">${icon('activity')}</div>
    <div>任务开始后，这里会实时显示<br />计划步骤 · 工具调用 · 审批 · 记忆与引用</div>`;
  return box;
}

function teamIdleHint() {
  const box = el('div', { class: 'ctx-empty' });
  box.innerHTML = `<div class="ctx-empty-ic">${icon('users')}</div>
    <div>团队模式已开启<br />说出目标后，总控会拆解任务、为子代理分配模型并并行执行</div>`;
  return box;
}

function runStatusText() {
  if (S.approvals.length) return '等待人工审批';
  if (S.busy) return S.statusLabel || PHASE_LABEL[S.phase] || RUN_STATUS_LABEL[S.runStatus] || '运行中';
  if (S.runStatus === 'done') return '已完成';
  if (S.runStatus === 'failed') return `失败：${fmt.truncate(S.runError || '未知错误', 60)}`;
  if (S.runStatus === 'cancelled') return '已取消';
  return '空闲';
}

function runStatusSection() {
  const wrap = el('div', { class: 'col gap-sm' });
  const row = el('div', { class: 'run-status' });
  if (S.busy) {
    row.appendChild(el('span', { class: 'spinner' }));
  } else {
    const tone = S.runStatus === 'done' ? 'ok' : S.runStatus === 'failed' ? 'err' : S.runStatus === 'cancelled' ? 'warn' : '';
    row.appendChild(el('span', { class: `dot ${tone}`.trim() }));
  }
  row.appendChild(el('span', { class: 'run-status-text', text: runStatusText() }));
  row.appendChild(el('span', { class: 'run-status-elapsed', 'data-run-elapsed': '1', text: runElapsedLabel() }));
  wrap.appendChild(row);

  const metaRow = el('div', { class: 'run-meta' });
  if (S.runId) metaRow.appendChild(el('span', { class: 'tag', text: `#${String(S.runId).slice(-8)}` }));
  metaRow.appendChild(el('span', { class: 'tag', text: S.mode === 'team' ? '团队模式' : '单 Agent' }));
  metaRow.appendChild(el('span', { class: 'tag', text: `档位 ${S.profile}` }));
  const usage = S.runUsage;
  if (usage) {
    const total = Number(usage.totalTokens) || (Number(usage.promptTokens) || 0) + (Number(usage.completionTokens) || 0);
    if (total) metaRow.appendChild(el('span', { class: 'tag', text: `${fmt.tokens(total)} tokens` }));
    if (Number(usage.costUsd)) metaRow.appendChild(el('span', { class: 'tag', text: fmt.money(usage.costUsd) }));
  }
  if (S.reconnecting) metaRow.appendChild(el('span', { class: 'tag', text: '连接重连中' }));
  wrap.appendChild(metaRow);

  if (S.busy) {
    const stop = el('button', { class: 'btn sm danger ctx-stop', type: 'button' });
    stop.innerHTML = `${icon('stop')} 停止任务`;
    stop.addEventListener('click', () => cancelRun());
    wrap.appendChild(stop);
  }
  return ctxSection({
    iconName: 'activity',
    title: '运行状态',
    sub: S.runId ? `#${String(S.runId).slice(-6)}` : '',
    body: wrap,
  });
}

function planSection() {
  const plan = S.plan;
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const done = steps.filter((step) => step.status === 'done').length;
  const body = el('div', { class: 'col gap-sm' });
  if (plan.summary) body.appendChild(el('div', { class: 'plan-summary', text: plan.summary }));
  const progressRow = el('div', { class: 'plan-progress' });
  const progress = el('div', { class: 'progress' });
  const bar = el('div', { class: 'progress-bar' });
  bar.style.width = `${steps.length ? Math.round((done / steps.length) * 100) : 0}%`;
  progress.appendChild(bar);
  progressRow.appendChild(progress);
  progressRow.appendChild(el('span', { text: `${done}/${steps.length} 步` }));
  body.appendChild(progressRow);
  const list = el('div', { class: 'plan-list' });
  steps.forEach((step, index) => list.appendChild(renderPlanStep(step, index)));
  body.appendChild(list);
  if (plan.complexity) body.appendChild(el('div', { class: 'hint', text: `复杂度：${plan.complexity}${plan.needsRetrieval ? ' · 需要检索' : ''}` }));
  return ctxSection({ iconName: 'layers', title: '计划步骤', sub: `${done}/${steps.length}`, body });
}

function renderPlanStep(step, index) {
  const row = el('div', { class: `plan-step ${step.status === 'running' ? 'running' : ''}` });
  const status = el('div', { class: `plan-status ${step.status}` });
  if (step.status === 'done') status.innerHTML = icon('check');
  else if (step.status === 'failed') status.innerHTML = icon('x');
  else if (step.status === 'running') status.innerHTML = '<span class="spinner" style="width:9px;height:9px;border-width:1.5px"></span>';
  else if (step.status === 'skipped') status.innerHTML = icon('pause');
  else status.textContent = String(index + 1);
  row.appendChild(status);

  const main = el('div', { class: 'plan-main' });
  const title = el('div', { class: 'plan-title' });
  if (step.id) title.appendChild(el('span', { class: 'plan-idx', text: step.id }));
  title.appendChild(el('span', { text: step.title || '未命名步骤' }));
  if (Array.isArray(step.tools) && step.tools.length) {
    title.appendChild(el('span', { class: 'tag', text: step.tools.join(' · ').slice(0, 42) }));
  }
  main.appendChild(title);
  if (step.detail) main.appendChild(el('div', { class: 'plan-detail', text: step.detail }));
  if (Array.isArray(step.dependsOn) && step.dependsOn.length) {
    const deps = el('div', { class: 'plan-deps' });
    for (const dep of step.dependsOn) deps.appendChild(el('span', { class: 'tag', text: `依赖 ${dep}` }));
    main.appendChild(deps);
  }
  if (step.result) main.appendChild(el('div', { class: 'plan-result', text: step.result }));
  row.appendChild(main);
  return row;
}

function teamSection() {
  const body = el('div', { class: 'agent-list' });
  for (const member of S.members) body.appendChild(renderAgentCard(member));
  if (!S.members.length) body.appendChild(el('div', { class: 'hint', text: '总控正在拆解目标并分配模型，成员即将就位…' }));
  const running = S.members.filter((m) => m.status === 'running' || m.status === 'executing').length;
  return ctxSection({
    iconName: 'users',
    title: 'AI 团队',
    sub: running ? `${running}/${S.members.length} 运行中` : `${S.members.length} 位成员`,
    body,
  });
}

function memberStatusTone(status) {
  if (status === 'done' || status === 'succeeded') return 'ok';
  if (status === 'failed' || status === 'error') return 'err';
  if (status === 'running' || status === 'executing' || status === 'thinking') return 'info';
  return 'warn';
}

function memberStatusText(member) {
  if (member.note) return member.note;
  const map = {
    pending: '等待中',
    running: '工作中',
    executing: '执行中',
    thinking: '思考中',
    done: '已完成',
    succeeded: '已完成',
    failed: '失败',
    error: '失败',
  };
  return map[member.status] || member.status || '待分配';
}

function renderAgentCard(member) {
  const status = member.status || 'pending';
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
  const modelText = `${providerName(member.providerId)}${member.modelId ? ` · ${member.modelId}` : ''}`;
  main.appendChild(el('div', { class: 'agent-model', title: modelText, text: modelText }));
  head.appendChild(main);
  const statusNode = el('span', { class: 'agent-status' });
  statusNode.appendChild(el('span', { class: `dot ${memberStatusTone(status)}` }));
  statusNode.appendChild(el('span', { text: memberStatusText(member) }));
  head.appendChild(statusNode);
  card.appendChild(head);

  if (member.task) card.appendChild(el('div', { class: 'agent-task', text: member.task }));
  if (member.summary) card.appendChild(el('div', { class: 'agent-summary', text: member.summary }));
  else if (Array.isArray(member.messages) && member.messages.length) {
    card.appendChild(el('div', { class: 'agent-summary', text: member.messages[member.messages.length - 1] }));
  }
  if (Array.isArray(member.dependsOn) && member.dependsOn.length) {
    const deps = el('div', { class: 'agent-deps' });
    for (const dep of member.dependsOn) deps.appendChild(el('span', { class: 'tag', text: `依赖 ${dep}` }));
    card.appendChild(deps);
  }
  const foot = el('div', { class: 'agent-foot' });
  if (member.tokens) foot.appendChild(el('span', { text: `${fmt.tokens(member.tokens)} tokens` }));
  if (member.costUsd) foot.appendChild(el('span', { text: fmt.money(member.costUsd) }));
  if (foot.childElementCount) card.appendChild(foot);
  return card;
}

function toolsSection() {
  const body = el('div', { class: 'tool-list' });
  for (const tool of S.tools.slice(-14)) body.appendChild(renderToolItem(tool));
  return ctxSection({ iconName: 'wrench', title: '工具调用', sub: `${S.tools.length} 次`, body });
}

function renderToolItem(tool) {
  const item = el('div', { class: `tool-item ${tool.status}` });
  const head = el('div', { class: 'tool-head' });
  if (tool.status === 'running') head.appendChild(el('span', { class: 'spinner', style: { width: '11px', height: '11px' } }));
  else head.appendChild(el('span', { class: `dot ${tool.status === 'ok' ? 'ok' : tool.status === 'err' ? 'err' : 'warn'}` }));
  head.appendChild(el('span', { class: 'tool-name', text: tool.name }));
  head.appendChild(el('span', { class: `badge ${RISK_TONE[tool.risk] || 'neutral'}`, text: RISK_LABEL[tool.risk] || '工具' }));
  if (tool.requiresApproval) head.appendChild(el('span', { class: 'badge warn', text: '需审批' }));
  if (tool.durationMs) head.appendChild(el('span', { class: 'tool-dur', text: fmt.ms(tool.durationMs) }));
  item.appendChild(head);
  if (tool.summary) item.appendChild(el('div', { class: 'tool-summary', text: tool.summary }));
  if (tool.args !== undefined && tool.args !== null) {
    item.appendChild(collapsibleJson('查看调用参数', 'tool-args', tool.args));
  }
  if (tool.preview) {
    item.appendChild(collapsibleJson('查看结果预览', 'tool-args', tool.preview));
  }
  return item;
}

function collapsibleJson(label, cls, value) {
  const details = el('details', { class: cls });
  details.appendChild(el('summary', { text: label }));
  details.appendChild(el('pre', { text: safeJson(value) }));
  return details;
}

function safeJson(value) {
  if (typeof value === 'string') return value.length > 3000 ? `${value.slice(0, 3000)}…` : value;
  try {
    const text = JSON.stringify(value, null, 2);
    if (!text) return String(value);
    return text.length > 3000 ? `${text.slice(0, 3000)}…` : text;
  } catch {
    return String(value);
  }
}

function memorySection() {
  const body = el('div', { class: 'col gap-sm' });
  for (const memory of S.memories.slice(0, 6)) {
    const row = el('div', { class: 'mem-item' });
    row.appendChild(el('span', { class: `tag mem-scope`, text: SCOPE_LABEL[memory.scope] || memory.scope || '记忆' }));
    row.appendChild(el('div', { class: 'mem-body', text: memory.content || '' }));
    body.appendChild(row);
  }
  return ctxSection({ iconName: 'brain', title: '记忆命中', sub: `${S.memories.length} 条`, body });
}

function citationsSection() {
  const body = el('div', { class: 'col gap-sm' });
  S.citations.slice(0, 8).forEach((item, index) => {
    const row = el('div', { class: 'cite-mini' });
    row.appendChild(el('span', { class: 'cite-idx', text: String(index + 1) }));
    const main = el('div', { class: 'cite-mini-main' });
    main.appendChild(el('div', { class: 'cite-mini-title', text: item.title || `来源 ${index + 1}` }));
    if (item.text) main.appendChild(el('div', { class: 'cite-mini-text', text: item.text }));
    row.appendChild(main);
    body.appendChild(row);
  });
  return ctxSection({ iconName: 'book', title: '引用来源', sub: `${S.citations.length} 条`, body });
}

function guardSection() {
  const body = el('div', { class: 'col gap-sm' });
  for (const warning of S.guard) {
    const row = el('div', { class: 'guard-item' });
    row.appendChild(el('span', { html: icon('shield') }));
    row.appendChild(el('div', { class: 'flex-1', text: `${GUARD_LABEL[warning.kind] || '安全提示'}：${warning.detail || ''}` }));
    body.appendChild(row);
  }
  return ctxSection({ iconName: 'shield', title: '安全护栏', sub: `${S.guard.length} 条`, body });
}

function routesSection() {
  const body = el('div', { class: 'col gap-sm' });
  for (const route of S.routeLog.slice(-8)) {
    const row = el('div', { class: 'route-item' });
    row.appendChild(el('span', { class: 'route-purpose', text: route.purpose || 'call' }));
    if (route.providerId) {
      const chip = el('span', { class: 'msg-chip-route' });
      chip.innerHTML = providerBadge(route.providerId, route.modelId || '');
      row.appendChild(chip);
    } else {
      row.appendChild(el('span', { class: 'hint', text: '路由中…' }));
    }
    if (route.fallback) row.appendChild(el('span', { class: 'badge warn', text: '降级' }));
    body.appendChild(row);
  }
  return ctxSection({ iconName: 'cpu', title: '模型路由', sub: `${S.routeLog.length} 次`, body });
}

function renderApprovalCard(approval) {
  const card = el('div', { class: 'approval-card', 'data-approval-id': approval.id });
  const head = el('div', { class: 'approval-head' });
  head.appendChild(el('span', { class: `badge ${RISK_TONE[approval.risk] || 'err'}`, text: RISK_LABEL[approval.risk] || '高风险' }));
  head.appendChild(el('span', { class: 'approval-title', text: approval.title || '需要人工审批' }));
  head.appendChild(
    el('span', {
      class: 'approval-countdown',
      'data-deadline': String(approval.deadlineAt || 0),
      text: countdownText(approval.deadlineAt),
    })
  );
  card.appendChild(head);

  const toolRow = el('div', { class: 'approval-tool' });
  toolRow.appendChild(el('span', { class: 'mono', text: approval.tool || '工具调用' }));
  if (approval.risk) toolRow.appendChild(el('span', { class: 'tag', text: RISK_LABEL[approval.risk] || approval.risk }));
  card.appendChild(toolRow);

  if (approval.reason) card.appendChild(el('div', { class: 'approval-reason', text: approval.reason }));
  if (approval.args !== undefined && approval.args !== null) {
    card.appendChild(collapsibleJson('查看调用参数', 'approval-args', approval.args));
  }

  const actions = el('div', { class: 'approval-actions' });
  const deny = el('button', { class: 'btn sm danger', type: 'button', 'data-decision': 'deny', text: '拒绝' });
  const approve = el('button', {
    class: 'btn sm primary',
    type: 'button',
    'data-decision': 'approve',
    text: approval.resolving ? '处理中…' : '批准执行',
  });
  if (approval.resolving) {
    approve.disabled = true;
    deny.disabled = true;
  }
  actions.appendChild(deny);
  actions.appendChild(approve);
  card.appendChild(actions);
  return card;
}

function countdownText(deadlineAt) {
  if (!deadlineAt) return '';
  const remaining = Number(deadlineAt) - Date.now();
  if (remaining <= 0) return '已超时，等待运行时处理…';
  return `剩余 ${formatClock(remaining)}`;
}

/* ================= 通用小工具 ================= */
function providerName(providerId) {
  if (!providerId) return '模型待分配';
  const list = state.models?.providers || state.health?.providers || [];
  const found = list.find((provider) => provider.id === providerId);
  return found?.name || providerId;
}

