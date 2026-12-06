/**
 * devices.js — 手机控制台页面（T5）
 *
 * 能力：
 *  - 手机访问：局域网 URL（/api/system.lanUrls）+ 复制 + PWA 添加到主屏幕提示；
 *  - ADB 状态：可用性 / 路径 / 版本 / 重新探测；
 *  - 设备列表：USB / 无线设备、状态徽标、刷新；无设备时展示 USB 调试与无线连接引导；
 *  - 无线连接：输入 IP:端口 → POST /api/devices/connect；
 *  - 设备镜像：轮询截图（默认 3s），点击/拖拽按缩放比例换算设备坐标后调用 action 接口；
 *  - 快捷操作：返回/主页/最近/唤醒/解锁/打开 App/输入文本/打开链接/四向滑动；
 *  - 设备信息：型号/品牌/Android/分辨率/电池/前台应用；
 *  - “让 AI 操作手机”：跳转工作台并预填目标（#/console?goal=...）。
 *
 * 约定：三态齐全（加载骨架 / 空状态引导 / 错误+重试），全部中文 UI，页面卸载时清理轮询与事件。
 */

import { api, ui, escapeHtml, toast, ensureCss, icon, fmt, modal } from './core.js';

const SHOT_INTERVAL_MS = 3000;
const SELECTED_KEY = 'ans.devices.selected';
const AUTO_KEY = 'ans.devices.autorefresh';
const PREFILL_KEY = 'ans.console.prefill';

const AI_EXAMPLES = [
  '打开设置，进入 WLAN 页面并截图告诉我当前 Wi-Fi',
  '返回桌面，然后打开计算器应用',
  '在手机浏览器打开 https://example.com 并截图',
];

let S = null;

/* ============================== 入口 ============================== */

export async function mount(root, ctx) {
  ensureCss('/css/devices.css');

  S = {
    root,
    ctx,
    loading: true,
    error: null,
    status: null,
    selected: readLocal(SELECTED_KEY, ''),
    activeSerial: '',
    info: null,
    infoSerial: '',
    infoLoading: false,
    infoError: null,
    autoRefresh: readLocal(AUTO_KEY, '1') !== '0',
    polling: false,
    timer: null,
    pollWasOn: false,
    shotUrl: null,
    shotAt: null,
    shotFailures: 0,
    shotLoading: false,
    actionBusy: false,
    installPrompt: null,
    disposed: false,
  };

  root.innerHTML = shellHtml();
  bindStatic();
  renderAll();
  await loadStatus(false);

  return cleanup;
}

function cleanup() {
  if (!S) return;
  S.disposed = true;
  stopPolling();
  if (S.shotUrl) {
    try {
      URL.revokeObjectURL(S.shotUrl);
    } catch {
      /* noop */
    }
    S.shotUrl = null;
  }
  window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.removeEventListener('appinstalled', onAppInstalled);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  S = null;
}

/* ============================== 小工具 ============================== */

function q(selector) {
  return S?.root?.querySelector(selector) || null;
}

function qa(selector) {
  return S?.root?.querySelectorAll(selector) || [];
}

function readLocal(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeLocal(key, value) {
  try {
    if (value === null || value === undefined || value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    /* 隐私模式下 localStorage 可能不可用 */
  }
}

function timeOf(date) {
  try {
    return new Date(date).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '—';
  }
}

function portOf(url) {
  try {
    return new URL(url).port || '8787';
  } catch {
    return '8787';
  }
}

/** 把浏览器原生英文网络错误转换成可读中文提示 */
function humanizeError(err) {
  const message = String(err?.message || err || '').trim();
  if (!message) return '未知错误';
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|net::ERR/i.test(message)) {
    return '网络请求失败：无法连接后端服务，请确认 node server.mjs 仍在运行';
  }
  return message;
}

function selectedDevice() {
  const devices = S?.status?.devices || [];
  return devices.find((device) => device.serial === S?.selected) || null;
}

/* ============================== 页面骨架 ============================== */

function shellHtml() {
  const autoChecked = S.autoRefresh ? 'checked' : '';
  return `
  <div class="page dev-page">
    <div class="page-head">
      <div class="dev-head-main">
        <div class="page-title"><span class="dev-title-ic">${icon('smartphone')}</span>手机控制台</div>
        <div class="page-sub">通过 ADB 连接 Android 手机，在电脑上实时查看屏幕并远程操作；同一 Wi-Fi 下手机也能直接打开本工作台。</div>
      </div>
      <div class="page-actions">
        <span class="dev-updated" id="dev-updated"></span>
        <button class="btn ghost" id="dev-refresh" type="button">${icon('refresh')}刷新设备</button>
        <button class="btn primary" id="dev-ai-top" type="button">${icon('spark')}让 AI 操作手机</button>
      </div>
    </div>

    <div id="dev-alert"></div>

    <div class="dev-top-grid">
      <section class="card dev-card dev-access-card">
        <div class="card-head">
          <div class="card-title">${icon('wifi')} 手机访问 <span class="sub">局域网 · 同一 Wi-Fi</span></div>
          <span class="badge info">PWA 可安装</span>
        </div>
        <div class="card-body" id="dev-access-body">
          <div class="dev-skeleton-wrap">${ui.skeleton('72%', 14)}${ui.skeleton('46%', 14)}${ui.skeleton('88%', 40)}</div>
        </div>
      </section>

      <section class="card dev-card dev-adb-card">
        <div class="card-head">
          <div class="card-title">${icon('terminal')} ADB 状态</div>
          <button class="btn ghost sm" id="dev-adb-refresh" type="button">${icon('refresh')}重新探测</button>
        </div>
        <div class="card-body" id="dev-adb-body">
          <div class="dev-skeleton-wrap">${ui.skeleton('58%', 14)}${ui.skeleton('100%', 14)}${ui.skeleton('80%', 14)}</div>
        </div>
      </section>
    </div>

    <section class="card dev-card dev-devices-card">
      <div class="card-head">
        <div class="card-title">${icon('smartphone')} 设备 <span class="sub" id="dev-devices-sub">正在扫描…</span></div>
        <button class="btn ghost sm" id="dev-devices-refresh" type="button">${icon('refresh')}刷新设备</button>
      </div>
      <div class="card-body" id="dev-devices-body">
        <div class="dev-skeleton-wrap">${ui.skeleton('100%', 46)}</div>
      </div>
    </section>

    <div class="dev-layout">
      <div class="dev-main">
        <section class="card dev-card dev-mirror-card">
          <div class="card-head dev-mirror-head">
            <div class="card-title">${icon('smartphone')} 设备镜像 <span class="sub" id="dev-mirror-sub">未选择设备</span></div>
            <div class="dev-mirror-tools">
              <label class="switch dev-mirror-switch" title="每 3 秒自动刷新截图">
                <input type="checkbox" id="dev-autorefresh" ${autoChecked} />
                <span class="track"></span>
                <span>自动刷新</span>
              </label>
              <button class="btn ghost sm" id="dev-shot-refresh" type="button">${icon('refresh')}截图</button>
            </div>
          </div>
          <div class="card-body dev-mirror-body">
            <div class="dev-mirror-stage" id="dev-mirror-stage">
              <div class="dev-phone" id="dev-phone" hidden>
                <div class="dev-phone-screen">
                  <img id="dev-shot" alt="手机屏幕截图" draggable="false" />
                  <div class="dev-shot-overlay" id="dev-shot-overlay" hidden></div>
                  <div class="dev-ripple-layer" id="dev-ripple-layer"></div>
                </div>
              </div>
              <div class="dev-mirror-empty" id="dev-mirror-empty"></div>
            </div>
            <div class="dev-mirror-foot">
              <span class="hint dev-mirror-hint" id="dev-mirror-hint">点击截图 = 点击手机屏幕；按住拖动 = 滑动（坐标自动缩放换算）。</span>
              <span class="dev-shot-time" id="dev-shot-time"></span>
            </div>
          </div>
        </section>

        <section class="card dev-card dev-actions-card">
          <div class="card-head">
            <div class="card-title">${icon('zap')} 快捷操作</div>
            <span class="dev-action-target" id="dev-action-target">未选择设备</span>
          </div>
          <div class="card-body dev-actions-body" id="dev-actions-body">
            <div class="dev-skeleton-wrap">${ui.skeleton('100%', 34)}${ui.skeleton('100%', 34)}</div>
          </div>
        </section>
      </div>

      <div class="dev-side">
        <section class="card dev-card dev-info-card">
          <div class="card-head">
            <div class="card-title">${icon('info')} 设备信息</div>
            <button class="btn ghost sm" id="dev-info-refresh" type="button" disabled>${icon('refresh')}刷新信息</button>
          </div>
          <div class="card-body" id="dev-info-body">
            <div class="dev-info-empty">${icon('info')}<span>选择设备后显示型号、系统、分辨率、电池与当前前台应用。</span></div>
          </div>
        </section>

        <section class="card dev-card dev-tips-card">
          <div class="card-head"><div class="card-title">${icon('shield')} 安全提示</div></div>
          <div class="card-body">
            <div class="hint">ADB 拥有很高的设备控制权限，请只连接信任的手机；本服务建议仅在本机或可信局域网内使用，不要把 ADB 暴露到公网。</div>
            <div class="hint">手机锁屏后部分操作会被系统拦截：先点「唤醒」再点「解锁」（部分机型仍需输入密码）。</div>
          </div>
        </section>
      </div>
    </div>

    <section class="card dev-card dev-ai-card" id="dev-ai-card">
      <div class="card-head">
        <div class="card-title">${icon('spark')} 让 AI 操作手机 <span class="sub">AI 调用 phone_* 工具，危险动作会请求审批</span></div>
      </div>
      <div class="card-body dev-ai-body">
        <div class="dev-ai-desc">用一句话描述目标，跳转到工作台后由 Agent 规划步骤并远程操作手机：点击、滑动、输入、打开应用、截图确认。</div>
        <div class="dev-ai-chips">
          ${AI_EXAMPLES.map((example) => `<button class="chip" type="button" data-goal="${escapeHtml(example)}">${escapeHtml(example)}</button>`).join('')}
        </div>
        <div class="dev-ai-compose">
          <textarea class="textarea" id="dev-ai-goal" rows="2" placeholder="例如：打开「设置」→ 查看当前 Wi-Fi 名称 → 截图告诉我结果"></textarea>
          <button class="btn primary" id="dev-ai-submit" type="button">${icon('arrow-right')}让 AI 操作手机</button>
        </div>
        <div class="hint dev-ai-foot">当前设备：<span id="dev-ai-device">未选择</span>。无设备时仍可跳转，AI 会先提示你连接手机。</div>
      </div>
    </section>
  </div>`;
}

/* ============================== 事件绑定 ============================== */

function bindStatic() {
  q('#dev-refresh')?.addEventListener('click', () => loadStatus(true));
  q('#dev-adb-refresh')?.addEventListener('click', () => loadStatus(true));
  q('#dev-devices-refresh')?.addEventListener('click', () => loadStatus(true));
  q('#dev-info-refresh')?.addEventListener('click', () => loadInfo());
  q('#dev-shot-refresh')?.addEventListener('click', () => loadShot({ manual: true }));

  q('#dev-autorefresh')?.addEventListener('change', (event) => {
    if (!S) return;
    S.autoRefresh = Boolean(event.target.checked);
    writeLocal(AUTO_KEY, S.autoRefresh ? '1' : '0');
    if (!S.autoRefresh) {
      stopPolling();
      toast('已关闭自动刷新', 'info', { timeout: 1400 });
    } else {
      startPolling({ immediate: true });
      toast('已开启自动刷新（每 3 秒）', 'ok', { timeout: 1400 });
    }
  });

  q('#dev-ai-top')?.addEventListener('click', () => {
    const goal = q('#dev-ai-goal')?.value.trim();
    if (goal) {
      jumpToConsole(goal);
      return;
    }
    q('#dev-ai-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => q('#dev-ai-goal')?.focus(), 260);
  });

  q('#dev-ai-submit')?.addEventListener('click', () => {
    const goal = q('#dev-ai-goal')?.value.trim() || '';
    if (!goal) {
      toast('请先描述你希望 AI 用手机完成的目标', 'warn');
      q('#dev-ai-goal')?.focus();
      return;
    }
    jumpToConsole(goal);
  });

  qa('[data-goal]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const textarea = q('#dev-ai-goal');
      if (!textarea) return;
      textarea.value = chip.getAttribute('data-goal') || '';
      textarea.focus();
    });
  });

  bindMirrorInteractions();
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);
  document.addEventListener('visibilitychange', onVisibilityChange);
}

function jumpToConsole(goal) {
  writeLocal(PREFILL_KEY, goal);
  writeLocal(PREFILL_KEY + '.at', String(Date.now()));
  toast('已跳转工作台，AI 将调用手机工具执行目标', 'ok', { timeout: 2200 });
  if (S?.ctx?.navigate) S.ctx.navigate(`console?goal=${encodeURIComponent(goal)}`);
  else location.hash = `#/console?goal=${encodeURIComponent(goal)}`;
}

function onBeforeInstallPrompt(event) {
  event.preventDefault();
  if (!S || S.disposed) return;
  S.installPrompt = event;
  renderAccess();
}

function onAppInstalled() {
  if (!S || S.disposed) return;
  S.installPrompt = null;
  toast('已添加到主屏幕', 'ok');
  renderAccess();
}

function onVisibilityChange() {
  if (!S || S.disposed) return;
  if (document.hidden) {
    if (S.polling) {
      S.pollWasOn = true;
      stopPolling();
    }
  } else if (S.pollWasOn) {
    S.pollWasOn = false;
    if (S.autoRefresh && selectedDevice()?.state === 'device') startPolling({ immediate: true });
  }
}

/* ============================== 动态命令 ============================== */

async function loadStatus(refresh = false) {
  if (!S || S.disposed) return;
  S.loading = true;
  S.error = null;
  renderAlert();
  updateUpdated();
  try {
    S.status = refresh ? await api.post('/api/devices/refresh', {}) : await api.get('/api/devices/status');
  } catch (err) {
    S.status = null;
    S.error = humanizeError(err) || '加载设备状态失败';
  }
  S.loading = false;
  if (!S || S.disposed) return;

  if (S.status) reconcileSelection();
  renderAll();
  if (S.status) activateSelection({ force: false });
}

function reconcileSelection() {
  const devices = S?.status?.devices || [];
  if (!devices.length) {
    S.selected = '';
    S.activeSerial = '';
    writeLocal(SELECTED_KEY, null);
    return;
  }
  const exists = devices.some((device) => device.serial === S.selected);
  if (!exists) {
    const usable = devices.find((device) => device.state === 'device') || devices[0];
    S.selected = usable.serial;
    writeLocal(SELECTED_KEY, S.selected);
  }
}

async function loadInfo() {
  if (!S || S.disposed) return;
  const device = selectedDevice();
  if (!device) {
    S.info = null;
    S.infoError = null;
    S.infoLoading = false;
    renderInfo();
    return;
  }
  S.infoLoading = true;
  S.infoError = null;
  renderInfo();
  try {
    S.info = await api.get(`/api/devices/${encodeURIComponent(device.serial)}/info`);
    if (S.info && S.info.ok === false) throw new Error(S.info.error || S.info.reason || '读取设备信息失败');
  } catch (err) {
    S.info = null;
    S.infoError = humanizeError(err) || '读取设备信息失败';
  } finally {
    S.infoLoading = false;
  }
  if (!S || S.disposed) return;
  renderInfo();
  renderActions();
}

/** 选中的设备变化后：加载信息、重置截图轮询 */
function activateSelection({ force = false } = {}) {
  if (!S || S.disposed) return;
  const device = selectedDevice();
  if (!device) {
    stopPolling();
    resetShot();
    renderMirror();
    renderActions();
    renderInfo();
    return;
  }
  if (S.activeSerial !== device.serial || force) {
    S.activeSerial = device.serial;
    S.shotFailures = 0;
    stopPolling();
    S.info = null;
    S.infoSerial = '';
    S.infoError = null;
    resetShot();
  }
  renderMirror();
  renderActions();
  if (S.activeSerial === device.serial && !S.info && !S.infoLoading && !S.infoError) {
    loadInfo();
  }
  if (device.state === 'device') {
    if (S.autoRefresh) startPolling({ immediate: true });
    else loadShot();
  } else {
    stopPolling();
    showStateOverlay(device);
  }
}

/* ============================== 渲染：通用 ============================== */

function renderAll() {
  renderAlert();
  renderAccess();
  renderAdb();
  renderDevices();
  renderMirror();
  renderActions();
  renderInfo();
  updateUpdated();
  const aiDevice = q('#dev-ai-device');
  if (aiDevice) {
    const device = selectedDevice();
    aiDevice.textContent = device ? `${device.label || device.serial}（${device.stateLabel || device.state}）` : '未选择设备';
  }
}

function renderAlert() {
  const box = q('#dev-alert');
  if (!box) return;
  if (S.error) {
    box.innerHTML = `<div class="dev-alert err">${icon('alert')}<span>${escapeHtml(S.error)}</span>
      <button class="btn ghost sm" id="dev-alert-retry" type="button">重试</button></div>`;
    q('#dev-alert-retry')?.addEventListener('click', () => loadStatus(true));
    return;
  }
  const hint = S.status?.hint;
  box.innerHTML = hint ? `<div class="dev-alert warn">${icon('alert')}<span>${escapeHtml(hint)}</span></div>` : '';
}

function updateUpdated() {
  const node = q('#dev-updated');
  if (!node) return;
  if (S.loading) {
    node.textContent = '正在刷新…';
    return;
  }
  node.textContent = S.status?.checkedAt ? `状态更新于 ${timeOf(S.status.checkedAt)}` : '';
}

/* ============================== 渲染：手机访问 / PWA ============================== */

function renderAccess() {
  const box = q('#dev-access-body');
  if (!box) return;
  const systemLan = S.ctx?.state?.system?.lanUrls || [];
  const lanUrls = systemLan.length ? systemLan : S.status?.lanUrls || [];
  const localUrl = S.status?.localUrl || S.ctx?.state?.system?.localUrl || location.origin;
  const port = portOf(localUrl);

  const urlRows = lanUrls.length
    ? lanUrls
        .map(
          (url) => `<div class="dev-url-row">
            <span class="dev-url-ic">${icon('wifi')}</span>
            <code class="dev-url mono">${escapeHtml(url)}</code>
            <button class="btn ghost sm" type="button" data-copy-url="${escapeHtml(url)}">${icon('copy')}复制</button>
          </div>`
        )
        .join('')
    : `<div class="dev-url-warn">${icon('alert')}<span>未检测到局域网 IPv4 地址：请确认电脑已连接 Wi-Fi 或网线后刷新。</span></div>`;

  box.innerHTML = `
    <div class="dev-url-list">
      ${urlRows}
      <div class="dev-url-row muted-row">
        <span class="dev-url-ic">${icon('globe')}</span>
        <code class="dev-url mono">${escapeHtml(localUrl)}</code>
        <span class="dev-url-note">仅本机访问</span>
      </div>
    </div>
    <div class="dev-access-grid">
      <div class="dev-access-steps">
        <div class="dev-access-title">${icon('wifi')} 手机访问三步走</div>
        <ol class="dev-steps">
          <li>手机与电脑连接同一个 Wi-Fi（或同一局域网）。</li>
          <li>手机浏览器输入上面的局域网地址，注意端口是 <code>${escapeHtml(port)}</code>。</li>
          <li>浏览器菜单选择「添加到主屏幕」，即可像 App 一样全屏使用。</li>
        </ol>
      </div>
      <div class="dev-pwa" id="dev-pwa-row">${pwaHtml()}</div>
    </div>
    <div class="dev-access-foot hint">
      当前页面：<code>${escapeHtml(location.origin)}</code>（本机 127.0.0.1 无法被手机访问）。
      手机打不开时，请放行 Windows 防火墙中 Node.js 的 <code>${escapeHtml(port)}</code> 端口；详细步骤见 docs/phone-access.md。
    </div>`;

  box.querySelectorAll('[data-copy-url]').forEach((button) => {
    button.addEventListener('click', () => ui.copy(button.getAttribute('data-copy-url') || ''));
  });
  wirePwa();
}

function pwaHtml() {
  const standalone =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    navigator.standalone === true;
  if (standalone) {
    return `<div class="dev-pwa-state">
      <span class="badge ok">${icon('check')}已作为应用运行</span>
      <div class="hint">当前处于独立窗口模式，继续使用即可。</div>
    </div>`;
  }
  return `<div class="dev-pwa-state">
    <div class="dev-pwa-title">${icon('download')} 添加到主屏幕</div>
    <div class="hint">${S.installPrompt ? '浏览器已就绪，点击下方按钮即可安装。' : 'Android Chrome：菜单 →「添加到主屏幕」；iOS Safari：分享 →「添加到主屏幕」。'}</div>
    <button class="btn soft sm" type="button" id="dev-install-btn">${icon('download')}${S.installPrompt ? '安装到主屏幕' : '查看安装步骤'}</button>
  </div>`;
}

function wirePwa() {
  const button = q('#dev-install-btn');
  if (!button) return;
  button.addEventListener('click', async () => {
    if (!S || S.disposed) return;
    if (S.installPrompt) {
      const prompt = S.installPrompt;
      S.installPrompt = null;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        toast(
          choice?.outcome === 'accepted' ? '已添加到主屏幕' : '已取消安装，可手动添加到主屏幕',
          choice?.outcome === 'accepted' ? 'ok' : 'info'
        );
      } catch (err) {
        toast(`安装提示不可用：${humanizeError(err)}`, 'warn');
      }
      renderAccess();
      return;
    }
    modal({
      title: '添加到主屏幕',
      width: 520,
      body: `<div class="dev-pwa-modal">
        <div class="dev-pwa-modal-title">Android（Chrome / Edge）</div>
        <ol class="dev-steps">
          <li>手机浏览器打开上方局域网地址。</li>
          <li>点击右上角菜单「⋮」。</li>
          <li>选择「添加到主屏幕」或「安装应用」并确认。</li>
        </ol>
        <div class="dev-pwa-modal-title">iOS（Safari）</div>
        <ol class="dev-steps">
          <li>手机 Safari 打开局域网地址。</li>
          <li>点击底部「分享」按钮。</li>
          <li>选择「添加到主屏幕」并确认。</li>
        </ol>
        <div class="hint">manifest 已声明 standalone 显示模式，添加后会以独立窗口打开本工作台。</div>
      </div>`,
      actions: [{ label: '知道了', cls: 'primary' }],
    });
  });
}

/* ============================== 渲染：ADB 状态 ============================== */

function renderAdb() {
  const box = q('#dev-adb-body');
  if (!box) return;
  if (!S.status) {
    if (S.error) {
      box.innerHTML = `<div class="dev-inline-error">${icon('alert')}<span>${escapeHtml(S.error)}</span>
        <button class="btn ghost sm" id="dev-adb-retry" type="button">重试</button></div>`;
      q('#dev-adb-retry')?.addEventListener('click', () => loadStatus(true));
    }
    return;
  }
  const status = S.status;
  if (!status.adbAvailable) {
    box.innerHTML = `
      <div class="dev-adb-state">
        <span class="badge err">${icon('alert')}未检测到 ADB</span>
      </div>
      <div class="dev-adb-reason">${escapeHtml(status.adbReason || status.guide?.adbNotFound || '未找到 adb 可执行文件')}</div>
      <div class="dev-kv">
        <div class="dev-kv-row"><span>推荐路径</span><code class="mono">../scrcpy/scrcpy-win64-v5.0.1/adb.exe</code></div>
        <div class="dev-kv-row"><span>或环境变量</span><code class="mono">ANS_ADB_PATH</code></div>
      </div>
      <div class="hint">配置完成后点击「重新探测」；不影响手机访问与 PWA 使用。</div>`;
    return;
  }
  const deviceCount = (status.devices || []).length;
  box.innerHTML = `
    <div class="dev-adb-state">
      <span class="badge ok">${icon('check')}ADB 可用</span>
      ${status.adbVersion ? `<span class="dev-ver mono">v${escapeHtml(status.adbVersion)}</span>` : ''}
      <span class="dev-adb-count">${deviceCount} 台设备</span>
    </div>
    <div class="dev-kv">
      <div class="dev-kv-row"><span>adb 路径</span><code class="mono dev-path" title="${escapeHtml(status.adbPath || '')}">${escapeHtml(status.adbPath || '未知')}</code></div>
      <div class="dev-kv-row"><span>探测来源</span><span>${escapeHtml(status.adbSource || '未知')}</span></div>
      ${status.reason ? `<div class="dev-kv-row"><span>提示</span><span class="text-amber">${escapeHtml(status.reason)}</span></div>` : ''}
    </div>
    <div class="dev-adb-tips">
      <div class="dev-block-title">${icon('info')} 提示</div>
      <div class="hint">adb server 默认占用 5037 端口：若被其他手机助手占用，先关闭它们再点「重新探测」。设备授权后会自动出现在上方「设备」列表。</div>
    </div>`;
}

/* ============================== 渲染：设备列表 + 无线连接 ============================== */

function renderDevices() {
  const box = q('#dev-devices-body');
  const sub = q('#dev-devices-sub');
  if (!box) return;

  if (!S.status) {
    if (S.error) {
      box.innerHTML = `<div class="dev-inline-error">${icon('alert')}<span>设备列表加载失败：${escapeHtml(S.error)}</span>
        <button class="btn ghost sm" id="dev-list-retry" type="button">重试</button></div>`;
      q('#dev-list-retry')?.addEventListener('click', () => loadStatus(true));
    }
    return;
  }

  const status = S.status;
  const devices = status.devices || [];
  if (sub) {
    sub.textContent = devices.length ? `${devices.length} 台` : status.adbAvailable ? '未连接' : 'ADB 不可用';
  }

  const listHtml = devices.length
    ? `<div class="dev-device-list">${devices.map(deviceRowHtml).join('')}</div>`
    : `<div class="dev-no-device">
        <span class="dev-no-device-ic">${icon('smartphone')}</span>
        <div class="dev-no-device-main">
          <div class="dev-no-device-title">${status.adbAvailable ? '暂未发现已连接设备' : 'ADB 不可用，无法扫描设备'}</div>
          <div class="dev-no-device-desc">${
            status.adbAvailable
              ? '用 USB 连接手机并开启 USB 调试，或在下方使用无线连接；连接后点击「刷新设备」。'
              : '请先在 ADB 状态卡中完成 adb 配置（已给出放置路径），然后重新探测。'
          }</div>
        </div>
      </div>`;

  box.innerHTML = listHtml + wirelessFormHtml();
  box.querySelectorAll('[data-device-serial]').forEach((button) => {
    button.addEventListener('click', () => selectDevice(button.getAttribute('data-device-serial') || ''));
  });
  wireWirelessForm();
}

function deviceRowHtml(device) {
  const active = device.serial === S.selected;
  const tone = device.state === 'device' ? 'ok' : device.state === 'unauthorized' ? 'warn' : 'err';
  return `<button class="dev-device ${active ? 'active' : ''}" data-device-serial="${escapeHtml(device.serial)}" type="button" title="${escapeHtml(device.serial)}">
    <span class="dev-device-ic">${icon('smartphone')}</span>
    <span class="dev-device-main">
      <span class="dev-device-name">${escapeHtml(device.label || device.serial)}</span>
      <span class="dev-device-meta mono">${escapeHtml(device.serial)}</span>
    </span>
    <span class="dev-device-tags">
      <span class="badge ${tone}">${escapeHtml(device.stateLabel || device.state)}</span>
      <span class="badge neutral">${device.transport === 'tcp' ? '无线' : 'USB'}</span>
    </span>
  </button>`;
}

function wirelessFormHtml() {
  return `<form class="dev-wireless" id="dev-wireless-form" autocomplete="off">
    <div class="dev-wireless-head">
      <span class="dev-block-title">${icon('wifi')} 无线连接（adb connect）</span>
      <span class="hint">省略端口默认 5555</span>
    </div>
    <div class="dev-wireless-row">
      <input class="input" id="dev-wireless-input" name="target" placeholder="192.168.1.8:5555" spellcheck="false" autocomplete="off" />
      <button class="btn soft" id="dev-wireless-btn" type="submit">连接</button>
    </div>
    <div class="hint">首次需先用 USB 授权手机，并在电脑终端执行 <code>adb tcpip 5555</code>；连接成功后上方会出现无线设备。</div>
  </form>`;
}

function wireWirelessForm() {
  const form = q('#dev-wireless-form');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!S || S.disposed) return;
    const input = q('#dev-wireless-input');
    const raw = (input?.value || '').trim();
    if (!raw) {
      toast('请输入手机 IP:端口，例如 192.168.1.8:5555', 'warn');
      input?.focus();
      return;
    }
    const match = raw.match(/^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!match) {
      toast('地址格式不正确，应为 IP:端口（例如 192.168.1.8:5555）', 'err');
      return;
    }
    const button = q('#dev-wireless-btn');
    const buttonText = button?.textContent || '连接';
    if (button) {
      button.disabled = true;
      button.textContent = '连接中…';
    }
    try {
      const result = await api.post('/api/devices/connect', {
        host: match[1],
        port: match[2] ? Number(match[2]) : undefined,
      });
      toast(result?.detail || `已连接 ${match[1]}`, 'ok', { timeout: 2600 });
      if (input) input.value = '';
      await loadStatus(true);
    } catch (err) {
      toast(`连接失败：${humanizeError(err)}`, 'err', { timeout: 5200 });
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = buttonText;
      }
    }
  });
}

function selectDevice(serial) {
  if (!S || S.disposed || !serial) return;
  if (S.selected === serial) return;
  S.selected = serial;
  writeLocal(SELECTED_KEY, serial);
  S.activeSerial = '';
  renderDevices();
  renderMirror();
  renderActions();
  renderInfo();
  updateUpdated();
  activateSelection({ force: true });
}

/* ============================== 渲染：镜像空状态 ============================== */

function mirrorEmptyHtml() {
  if (!S.status) {
    if (S.error) {
      return `<div class="dev-mirror-state">
        <span class="dev-mirror-ic">${icon('alert')}</span>
        <div class="dev-mirror-title">设备状态加载失败</div>
        <div class="dev-mirror-desc">${escapeHtml(S.error)}</div>
        <button class="btn ghost sm" type="button" data-mirror-retry>重试</button>
      </div>`;
    }
    return `<div class="dev-mirror-state"><span class="dev-mirror-ic">${ui.spinner()}</span><div class="dev-mirror-title">正在扫描设备…</div></div>`;
  }

  const status = S.status;
  if (!status.adbAvailable) {
    return `<div class="dev-mirror-guide">
      <div class="dev-mirror-guide-head">
        <span class="dev-mirror-ic">${icon('terminal')}</span>
        <div>
          <div class="dev-mirror-title">未检测到 ADB，暂时无法镜像手机屏幕</div>
          <div class="dev-mirror-desc">配置好 adb 后即可实时截图并远程操作；手机访问、PWA 不受影响。</div>
        </div>
      </div>
      <div class="dev-guide-block">
        <div class="dev-block-title">配置方式（任选其一）</div>
        <ul class="dev-list">
          <li>把 <code>adb.exe</code> 放到项目同级的 <code>../scrcpy/scrcpy-win64-v5.0.1/</code>（推荐）。</li>
          <li>设置环境变量 <code>ANS_ADB_PATH</code> 指向 adb 可执行文件。</li>
          <li>安装 Android SDK Platform-Tools，把 <code>platform-tools</code> 加入 <code>PATH</code>。</li>
        </ul>
        <div class="hint">${escapeHtml(status.adbReason || '')}</div>
      </div>
      <div class="dev-mirror-actions">
        <button class="btn soft" type="button" data-adb-refresh>${icon('refresh')}重新探测 ADB</button>
      </div>
    </div>`;
  }

  const guide = status.guide || {};
  const steps = (guide.usbSteps || []).map((step) => `<li>${escapeHtml(step)}</li>`).join('');
  return `<div class="dev-mirror-guide">
    <div class="dev-mirror-guide-head">
      <span class="dev-mirror-ic">${icon('smartphone')}</span>
      <div>
        <div class="dev-mirror-title">未连接手机</div>
        <div class="dev-mirror-desc">用 USB 连接并开启 USB 调试，或在下方使用「无线连接」，即可实时查看手机屏幕并远程操作。</div>
      </div>
    </div>
    <div class="dev-guide-block">
      <div class="dev-block-title">USB 调试引导</div>
      <ol class="dev-steps">${steps}</ol>
    </div>
    <div class="dev-guide-block">
      <div class="dev-block-title">无线连接（需先 USB 授权）</div>
      <div class="dev-cmd"><code>adb tcpip 5555</code><span>→</span><code>adb connect 手机IP:5555</code></div>
      <div class="hint">也可以在下方「无线连接」中直接输入手机 IP:5555。</div>
    </div>
    <div class="dev-mirror-actions">
      <button class="btn soft" type="button" data-devices-refresh>${icon('refresh')}重新扫描设备</button>
    </div>
  </div>`;
}

function wireMirrorEmpty() {
  qa('[data-mirror-retry]').forEach((button) => button.addEventListener('click', () => loadStatus(true)));
  qa('[data-adb-refresh]').forEach((button) => button.addEventListener('click', () => loadStatus(true)));
  qa('[data-devices-refresh]').forEach((button) => button.addEventListener('click', () => loadStatus(true)));
}

function renderMirror() {
  const phone = q('#dev-phone');
  const empty = q('#dev-mirror-empty');
  const subtitle = q('#dev-mirror-sub');
  const hint = q('#dev-mirror-hint');
  if (!phone || !empty || !subtitle) return;

  const device = selectedDevice();
  if (!device) {
    phone.hidden = true;
    empty.hidden = false;
    subtitle.textContent = '未选择设备';
    empty.innerHTML = mirrorEmptyHtml();
    wireMirrorEmpty();
    if (hint) hint.textContent = '连接手机后，截图会每 3 秒自动刷新；点击截图 = 点击手机屏幕。';
    return;
  }

  phone.hidden = false;
  empty.hidden = true;
  subtitle.textContent = `${device.label || device.serial} · ${device.stateLabel || device.state}`;
  if (hint) {
    hint.textContent =
      device.state === 'device'
        ? '点击截图 = 点击手机屏幕；按住拖动 = 滑动（坐标按截图缩放比例自动换算）。'
        : '设备当前不可操作：请先完成授权或检查连接。';
  }
  if (device.state !== 'device') showStateOverlay(device);
}

function showStateOverlay(device) {
  const message =
    device.state === 'unauthorized'
      ? '设备未授权：请在手机弹窗点击「允许 USB 调试」，然后点击「刷新设备」。'
      : device.state === 'offline'
        ? '设备离线：请重新插拔数据线或重启 adb 后重试。'
        : `设备状态为「${device.stateLabel || device.state}」，暂时无法截图。`;
  setShotOverlay('error', message, { retry: false });
}

function setShotOverlay(kind, message, { retry = false } = {}) {
  const overlay = q('#dev-shot-overlay');
  if (!overlay) return;
  if (!kind) {
    overlay.hidden = true;
    overlay.className = 'dev-shot-overlay';
    overlay.innerHTML = '';
    return;
  }
  overlay.hidden = false;
  overlay.className = `dev-shot-overlay ${kind}`;
  if (kind === 'loading') {
    overlay.innerHTML = `<div class="dev-overlay-card">${ui.spinner()}<span>${escapeHtml(message || '正在获取截图…')}</span></div>`;
    return;
  }
  overlay.innerHTML = `<div class="dev-overlay-card dev-overlay-error">
    ${icon('alert')}
    <span>${escapeHtml(message || '截图失败')}</span>
    ${retry ? '<button class="btn ghost sm" id="dev-overlay-retry" type="button">重试截图</button>' : ''}
  </div>`;
  if (retry) q('#dev-overlay-retry')?.addEventListener('click', () => loadShot({ manual: true }));
}

function updateShotTime() {
  const node = q('#dev-shot-time');
  if (!node) return;
  node.textContent = S.shotAt ? `上次截图 ${timeOf(S.shotAt)}` : '';
}

function resetShot() {
  const image = q('#dev-shot');
  if (S.shotUrl) {
    try {
      URL.revokeObjectURL(S.shotUrl);
    } catch {
      /* noop */
    }
    S.shotUrl = null;
  }
  if (image) image.removeAttribute('src');
  S.shotAt = null;
  S.shotFailures = 0;
  const rippleLayer = q('#dev-ripple-layer');
  if (rippleLayer) rippleLayer.innerHTML = '';
  setShotOverlay(null);
  updateShotTime();
}

/* ============================== 截图轮询 ============================== */

async function loadShot({ manual = false } = {}) {
  if (!S || S.disposed) return;
  const device = selectedDevice();
  if (!device) return;
  if (device.state !== 'device') {
    showStateOverlay(device);
    return;
  }
  if (S.shotLoading) return;
  const image = q('#dev-shot');
  if (!image) return;

  S.shotLoading = true;
  if (!S.shotUrl) setShotOverlay('loading', '正在获取手机截图…');
  try {
    const response = await fetch(`/api/devices/${encodeURIComponent(device.serial)}/screenshot?t=${Date.now()}`, {
      cache: 'no-store',
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('image/png')) {
      let message = `截图失败（HTTP ${response.status}）`;
      try {
        const data = await response.json();
        message = data?.error || data?.reason || message;
      } catch {
        /* 非 JSON 响应 */
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error('截图数据为空');
    const url = URL.createObjectURL(blob);
    try {
      const probe = new Image();
      probe.src = url;
      await probe.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('截图图片解码失败，请重试');
    }
    if (!S || S.disposed) {
      URL.revokeObjectURL(url);
      return;
    }
    if (S.shotUrl) {
      try {
        URL.revokeObjectURL(S.shotUrl);
      } catch {
        /* noop */
      }
    }
    S.shotUrl = url;
    image.src = url;
    S.shotAt = new Date();
    S.shotFailures = 0;
    setShotOverlay(null);
    updateShotTime();
  } catch (err) {
    if (!S || S.disposed) return;
    S.shotFailures += 1;
    setShotOverlay('error', humanizeError(err) || '截图失败', { retry: true });
    if (manual) toast(`截图失败：${humanizeError(err)}`, 'err');
    if (S.shotFailures >= 3) {
      stopPolling();
      toast('连续截图失败，已暂停自动刷新；可点击「截图」手动重试', 'warn', { timeout: 4600 });
    }
  } finally {
    S.shotLoading = false;
  }
}

function startPolling({ immediate = false } = {}) {
  if (!S || S.disposed) return;
  const device = selectedDevice();
  if (!device || device.state !== 'device') return;
  S.polling = true;
  scheduleNextShot(immediate ? 80 : SHOT_INTERVAL_MS);
}

function stopPolling() {
  if (!S) return;
  S.polling = false;
  if (S.timer) {
    clearTimeout(S.timer);
    S.timer = null;
  }
}

function scheduleNextShot(delay) {
  if (!S || S.disposed) return;
  if (S.timer) {
    clearTimeout(S.timer);
    S.timer = null;
  }
  S.timer = setTimeout(runShotCycle, Math.max(0, delay));
}

async function runShotCycle() {
  if (!S || S.disposed) return;
  S.timer = null;
  if (!S.polling) return;
  await loadShot();
  if (!S || S.disposed || !S.polling) return;
  scheduleNextShot(SHOT_INTERVAL_MS);
}

/** 操作后尽快刷新一张截图（自动刷新开启时提前触发，否则单次截图） */
function hintShotSoon(delay = 600) {
  if (!S || S.disposed) return;
  if (S.polling) scheduleNextShot(delay);
  else loadShot();
}

/* ============================== 镜像点击 / 滑动 ============================== */

function bindMirrorInteractions() {
  const image = q('#dev-shot');
  if (!image) return;
  let start = null;

  const pointToDevice = (clientX, clientY) => {
    const rect = image.getBoundingClientRect();
    const naturalWidth = image.naturalWidth;
    const naturalHeight = image.naturalHeight;
    if (!rect.width || !rect.height || !naturalWidth || !naturalHeight) return null;
    const x = Math.round(((clientX - rect.left) / rect.width) * naturalWidth);
    const y = Math.round(((clientY - rect.top) / rect.height) * naturalHeight);
    return {
      x: Math.max(0, Math.min(naturalWidth - 1, x)),
      y: Math.max(0, Math.min(naturalHeight - 1, y)),
    };
  };

  image.addEventListener('pointerdown', (event) => {
    if (!S || S.disposed || S.actionBusy) return;
    const device = selectedDevice();
    if (!device || device.state !== 'device') return;
    start = { x: event.clientX, y: event.clientY, at: performance.now() };
    try {
      image.setPointerCapture(event.pointerId);
    } catch {
      /* 老浏览器忽略 */
    }
    image.classList.add('dragging');
  });

  image.addEventListener('pointerup', async (event) => {
    if (!start) return;
    const startPoint = start;
    start = null;
    image.classList.remove('dragging');
    const from = pointToDevice(startPoint.x, startPoint.y);
    const to = pointToDevice(event.clientX, event.clientY);
    if (!from || !to) return;
    const distance = Math.hypot(event.clientX - startPoint.x, event.clientY - startPoint.y);
    if (distance >= 18) {
      const duration = Math.min(Math.max(Math.round(performance.now() - startPoint.at), 120), 1200);
      const result = await runDeviceAction(
        'swipe',
        { x1: from.x, y1: from.y, x2: to.x, y2: to.y, duration },
        `已滑动 (${from.x},${from.y}) → (${to.x},${to.y})`
      );
      if (result?.ok) rippleAt(to, 'swipe');
    } else {
      const result = await runDeviceAction('tap', { x: from.x, y: from.y }, `已点击 (${from.x}, ${from.y})`);
      if (result?.ok) rippleAt(from, 'tap');
    }
  });

  const cancel = () => {
    start = null;
    image.classList.remove('dragging');
  };
  image.addEventListener('pointercancel', cancel);
  image.addEventListener('dragstart', (event) => event.preventDefault());
}

function rippleAt(point, kind = 'tap') {
  const layer = q('#dev-ripple-layer');
  const image = q('#dev-shot');
  if (!layer || !image || !image.naturalWidth) return;
  const ripple = document.createElement('span');
  ripple.className = `dev-ripple ${kind}`;
  ripple.style.left = `${(point.x / image.naturalWidth) * 100}%`;
  ripple.style.top = `${(point.y / image.naturalHeight) * 100}%`;
  layer.appendChild(ripple);
  setTimeout(() => ripple.remove(), 560);
}

/* ============================== 设备操作 ============================== */

async function runDeviceAction(action, params, fallbackDetail) {
  if (!S || S.disposed) return { ok: false };
  const device = selectedDevice();
  if (!device) {
    toast('请先选择设备', 'warn');
    return { ok: false };
  }
  if (device.state !== 'device') {
    toast('设备当前不可操作，请检查授权或连接状态', 'warn');
    return { ok: false };
  }
  if (S.actionBusy) {
    toast('上一个操作还在执行，请稍候', 'warn');
    return { ok: false };
  }
  S.actionBusy = true;
  try {
    const result = await api.post(`/api/devices/${encodeURIComponent(device.serial)}/action`, { action, params });
    toast(result?.detail || fallbackDetail || '操作已执行', 'ok', { timeout: 1800 });
    hintShotSoon(600);
    return result || { ok: true };
  } catch (err) {
    toast(`操作失败：${humanizeError(err)}`, 'err', { timeout: 4200 });
    return { ok: false, error: humanizeError(err) };
  } finally {
    if (S) S.actionBusy = false;
  }
}

function swipePreset(direction) {
  const size = S?.info?.wmSize || {};
  const width = Number(size.width);
  const height = Number(size.height);
  if (!width || !height) {
    toast('设备信息尚未加载，暂时无法滑动', 'warn');
    return;
  }
  const cx = Math.round(width / 2);
  const cy = Math.round(height / 2);
  const presets = {
    up: [cx, Math.round(height * 0.78), cx, Math.round(height * 0.3)],
    down: [cx, Math.round(height * 0.3), cx, Math.round(height * 0.78)],
    left: [Math.round(width * 0.82), cy, Math.round(width * 0.18), cy],
    right: [Math.round(width * 0.18), cy, Math.round(width * 0.82), cy],
  };
  const labels = { up: '上滑', down: '下滑', left: '左滑', right: '右滑' };
  const preset = presets[direction];
  if (!preset) return;
  const [x1, y1, x2, y2] = preset;
  runDeviceAction('swipe', { x1, y1, x2, y2, duration: 320 }, `已${labels[direction]}（${x1},${y1} → ${x2},${y2}）`);
}

/* ============================== 渲染：快捷操作 ============================== */

function renderActions() {
  const box = q('#dev-actions-body');
  const target = q('#dev-action-target');
  if (!box) return;
  const device = selectedDevice();
  const ready = Boolean(device && device.state === 'device');
  if (target) {
    target.textContent = device ? `${device.label || device.serial}（${device.stateLabel || device.state}）` : '未选择设备';
  }
  const disabled = ready ? '' : 'disabled';
  const size = S.info?.wmSize || {};
  const canSwipe = ready && Boolean(size.width && size.height);
  const swipeDisabled = canSwipe ? '' : 'disabled';

  box.innerHTML = `
    <div class="dev-actions-section">
      <div class="dev-actions-label">系统导航</div>
      <div class="dev-quick-grid">
        <button class="dev-quick-btn" type="button" data-device-action="back" ${disabled}><span>返回</span><span class="dev-quick-key">BACK</span></button>
        <button class="dev-quick-btn" type="button" data-device-action="home" ${disabled}><span>主页</span><span class="dev-quick-key">HOME</span></button>
        <button class="dev-quick-btn" type="button" data-device-action="recents" ${disabled}><span>最近任务</span><span class="dev-quick-key">RECENTS</span></button>
        <button class="dev-quick-btn" type="button" data-device-action="wake" ${disabled}><span>唤醒</span><span class="dev-quick-key">WAKE</span></button>
        <button class="dev-quick-btn" type="button" data-device-action="unlock" ${disabled}><span>解锁</span><span class="dev-quick-key">UNLOCK</span></button>
      </div>
    </div>
    <div class="dev-actions-section">
      <div class="dev-actions-label">滑动 <span class="hint">${canSwipe ? `${size.width} × ${size.height}` : '等待设备信息加载'}</span></div>
      <div class="dev-quick-grid dev-swipe-grid">
        <button class="dev-quick-btn" type="button" data-swipe-dir="up" ${swipeDisabled}><span>上滑</span><span class="dev-quick-key">↑</span></button>
        <button class="dev-quick-btn" type="button" data-swipe-dir="down" ${swipeDisabled}><span>下滑</span><span class="dev-quick-key">↓</span></button>
        <button class="dev-quick-btn" type="button" data-swipe-dir="left" ${swipeDisabled}><span>左滑</span><span class="dev-quick-key">←</span></button>
        <button class="dev-quick-btn" type="button" data-swipe-dir="right" ${swipeDisabled}><span>右滑</span><span class="dev-quick-key">→</span></button>
      </div>
    </div>
    <div class="dev-actions-section">
      <div class="dev-actions-label">打开 App</div>
      <div class="dev-inline-form">
        <input class="input" id="dev-open-app" placeholder="com.android.settings" spellcheck="false" autocomplete="off" ${disabled} />
        <button class="btn soft" type="button" id="dev-open-app-btn" ${disabled}>打开</button>
      </div>
      <div class="hint">填写 Android 应用包名（支持别名 settings/设置）；应用显示名称无法直接启动。</div>
    </div>
    <div class="dev-actions-section">
      <div class="dev-actions-label">输入文本</div>
      <div class="dev-inline-form">
        <input class="input" id="dev-input-text" placeholder="Hello from AI Native Studio" spellcheck="false" autocomplete="off" ${disabled} />
        <button class="btn soft" type="button" id="dev-input-text-btn" ${disabled}>发送</button>
      </div>
      <div class="hint">ADB input 仅支持 ASCII 字符；中文/emoji 请直接在手机上使用输入法。</div>
    </div>
    <div class="dev-actions-section">
      <div class="dev-actions-label">打开链接</div>
      <div class="dev-inline-form">
        <input class="input" id="dev-open-url" placeholder="https://example.com" spellcheck="false" autocomplete="off" ${disabled} />
        <button class="btn soft" type="button" id="dev-open-url-btn" ${disabled}>打开</button>
      </div>
    </div>`;

  box.querySelectorAll('[data-device-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.getAttribute('data-device-action');
      const labels = { back: '已返回', home: '已回主页', recents: '已打开最近任务', wake: '已唤醒屏幕', unlock: '已尝试解锁' };
      runDeviceAction(action, {}, labels[action] || '操作已执行');
    });
  });
  box.querySelectorAll('[data-swipe-dir]').forEach((button) => {
    button.addEventListener('click', () => swipePreset(button.getAttribute('data-swipe-dir')));
  });

  const openApp = q('#dev-open-app');
  const openAppBtn = q('#dev-open-app-btn');
  const submitOpenApp = () => {
    const value = (openApp?.value || '').trim();
    if (!value) {
      toast('请输入 Android 应用包名，例如 com.android.settings', 'warn');
      openApp?.focus();
      return;
    }
    runDeviceAction('open_app', { app: value }, `已请求打开 ${value}`);
  };
  openAppBtn?.addEventListener('click', submitOpenApp);
  openApp?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitOpenApp();
    }
  });

  const textInput = q('#dev-input-text');
  const textBtn = q('#dev-input-text-btn');
  const submitText = () => {
    const value = textInput?.value || '';
    if (!value) {
      toast('请输入要发送到手机的文本', 'warn');
      textInput?.focus();
      return;
    }
    runDeviceAction('text', { text: value }, '文本已发送');
  };
  textBtn?.addEventListener('click', submitText);
  textInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitText();
    }
  });

  const urlInput = q('#dev-open-url');
  const urlBtn = q('#dev-open-url-btn');
  const submitUrl = () => {
    const value = (urlInput?.value || '').trim();
    if (!value) {
      toast('请输入要打开的链接（http/https）', 'warn');
      urlInput?.focus();
      return;
    }
    runDeviceAction('open_url', { url: value }, '已在手机打开链接');
  };
  urlBtn?.addEventListener('click', submitUrl);
  urlInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitUrl();
    }
  });
}

/* ============================== 渲染：设备信息 ============================== */

function renderInfo() {
  const box = q('#dev-info-body');
  const refreshButton = q('#dev-info-refresh');
  if (!box) return;
  const device = selectedDevice();
  if (refreshButton) refreshButton.disabled = !device || device.state !== 'device';

  if (!device) {
    box.innerHTML = `<div class="dev-info-empty">${icon('info')}<span>选择设备后显示型号、系统、分辨率、电池与当前前台应用。</span></div>`;
    return;
  }
  if (S.infoLoading) {
    box.innerHTML = `<div class="dev-info-loading">${ui.spinner()}<span>正在读取设备信息…</span></div>`;
    return;
  }
  if (S.infoError) {
    box.innerHTML = `<div class="dev-info-error">${icon('alert')}<span>${escapeHtml(S.infoError)}</span>
      <button class="btn ghost sm" id="dev-info-retry" type="button">重试</button></div>`;
    q('#dev-info-retry')?.addEventListener('click', () => loadInfo());
    return;
  }
  const info = S.info;
  if (!info) {
    box.innerHTML = `<div class="dev-info-empty">${icon('info')}<span>暂无设备信息。</span></div>`;
    return;
  }
  const rows = [
    ['型号', info.model || '未知'],
    ['品牌', [info.brand, info.manufacturer].filter(Boolean).join(' / ') || '未知'],
    ['Android', info.androidVersion ? `${info.androidVersion}（API ${info.sdk ?? '?'}）` : '未知'],
    ['分辨率', info.wmSize?.width ? `${info.wmSize.width} × ${info.wmSize.height}` : '未知'],
    ['屏幕密度', info.density ? `${info.density} dpi` : '未知'],
    [
      '电池',
      info.battery && info.battery.level !== null && info.battery.level !== undefined
        ? `${info.battery.level}% · ${info.battery.statusLabel}${info.battery.charging ? ' · 充电中' : ''}`
        : '未知',
    ],
    ['前台应用', info.currentApp?.package || '未知'],
  ];
  box.innerHTML = `
    <div class="dev-info-grid">
      ${rows
        .map(
          ([label, value]) => `<div class="dev-info-item">
            <span class="dev-info-label">${escapeHtml(label)}</span>
            <span class="dev-info-value" title="${escapeHtml(String(value))}">${escapeHtml(String(value))}</span>
          </div>`
        )
        .join('')}
    </div>
    <div class="dev-info-foot">
      <span>序列号</span><code class="mono">${escapeHtml(info.serial || device.serial)}</code>
      <span class="dev-info-dot">·</span>
      <span>更新于 ${escapeHtml(fmt.dateTime(info.checkedAt))}</span>
    </div>`;
}
