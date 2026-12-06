/**
 * adb.mjs — Android ADB 设备桥（零 npm 依赖，仅 node: 内置模块）。
 *
 * 设计原则：
 *  1. 一律使用 child_process.execFile + 参数数组调用 adb，禁止拼接 shell 命令，杜绝命令注入；
 *  2. 每条命令都有超时与输出上限；所有函数**不抛异常**，失败返回 { ok:false, reason:'中文原因' }；
 *  3. adb 不在 / 无设备 / 未授权 / 离线时，返回结构化提示，由 UI 展示引导而不是报错；
 *  4. adb 路径探测顺序：ANS_ADB_PATH → 内置 ../scrcpy/scrcpy-win64-v5.0.1/adb.exe
 *     → ANDROID_HOME/ANDROID_SDK_ROOT → 常见 SDK 路径 → PATH。
 *
 * 注意：Windows 上 adb 启动后台服务（adb server）时需要可写的临时目录，
 * 若系统 %TEMP% 权限受限会报 "cannot open ...adb.log: Permission denied"。
 * 因此本模块为 adb 子进程把 TEMP/TMP 指到 <dataDir>/adb-tmp，避免该环境问题。
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { homedir, networkInterfaces } from 'node:os';
import { config } from '../config.mjs';

/* ============================== 常量 ============================== */

const CMD_TIMEOUT_MS = 12_000;
const LIST_TIMEOUT_MS = 15_000;
const SCREENSHOT_TIMEOUT_MS = 20_000;
const CONNECT_TIMEOUT_MS = 25_000;
const MAX_BUFFER = 32 * 1024 * 1024; // 截图/大型 dumpsys 足够用
const MAX_TEXT_LENGTH = 500;
const ADB_CACHE_TTL_MS = 60_000;
const SCPY_DIR_NAME = 'scrcpy-win64-v5.0.1';

const KEY_MAP = Object.freeze({
  back: 4,
  返回: 4,
  home: 3,
  主页: 3,
  recents: 187,
  app_switch: 187,
  最近任务: 187,
  menu: 82,
  菜单: 82,
  power: 26,
  电源: 26,
  wake: 224,
  wakeup: 224,
  唤醒: 224,
  sleep: 223,
  enter: 66,
  回车: 66,
  delete: 67,
  del: 67,
  删除: 67,
  tab: 61,
  escape: 111,
  esc: 111,
  search: 84,
  搜索: 84,
  volume_up: 24,
  volume_down: 25,
  camera: 27,
  notification: 83,
  dpad_up: 19,
  dpad_down: 20,
  dpad_left: 21,
  dpad_right: 22,
  dpad_center: 23,
  media_play_pause: 85,
});

const APP_ALIASES = Object.freeze({
  settings: 'com.android.settings',
  '设置': 'com.android.settings',
  '系统设置': 'com.android.settings',
});

const DEVICE_STATE_LABELS = Object.freeze({
  device: '已连接',
  unauthorized: '未授权',
  offline: '离线',
  bootloader: 'Bootloader',
  recovery: 'Recovery',
  sideload: 'Sideload',
  authorizing: '授权中',
  connecting: '连接中',
  unknown: '未知',
});

/* ============================== 小工具 ============================== */

function delay(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function firstLine(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)[0] || '';
}

function truncate(text, max = 120) {
  const value = String(text ?? '');
  return value.length > max ? value.slice(0, max - 1) + '…' : value;
}

function adbBinName() {
  return process.platform === 'win32' ? 'adb.exe' : 'adb';
}

function adbTempDir() {
  const dir = join(config.dataDir, 'adb-tmp');
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* 目录已存在或不可写时交给 adb 自己处理 */
  }
  return dir;
}

/** 校验设备序列号：只允许字母数字与 . _ : -，且不以 - 开头（防止被 adb 当成参数解析） */
function validateSerial(serial) {
  const value = String(serial ?? '').trim();
  if (!value) return { ok: false, reason: '缺少设备序列号（serial）' };
  if (value.length > 128) return { ok: false, reason: '设备序列号过长' };
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) {
    return { ok: false, reason: `设备序列号格式不正确：${truncate(value, 60)}` };
  }
  return { ok: true, serial: value };
}

function toInt(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function isPngBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

/** 把 `adb shell screencap -p`（历史上在 Windows 会把 \n 转成 \r\n）修正为合法 PNG */
function normalizeShellPng(buffer) {
  if (!Buffer.isBuffer(buffer)) return buffer;
  const raw = buffer.toString('latin1');
  if (!raw.includes('\r\n')) return buffer;
  return Buffer.from(raw.replace(/\r\n/g, '\n'), 'latin1');
}

/* ============================== adb 调用 ============================== */

/**
 * 执行一次 adb 命令。
 * @param {string} bin adb 可执行文件绝对路径
 * @param {string[]} args 参数数组（绝不经过 shell）
 * @param {{timeout?:number, binary?:boolean}} options
 * @returns {Promise<{ok:boolean, timedOut:boolean, code:any, message?:string, stdout:string, stdoutBuffer:Buffer|null, stderr:string}>}
 */
function execAdb(bin, args, { timeout = CMD_TIMEOUT_MS, binary = false } = {}) {
  const tmp = adbTempDir();
  return new Promise((resolvePromise) => {
    execFile(
      bin,
      args,
      {
        timeout,
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        encoding: binary ? 'buffer' : 'utf8',
        env: { ...process.env, TEMP: tmp, TMP: tmp },
      },
      (error, stdout, stderr) => {
        const stdoutBuffer = binary ? (Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '')) : null;
        const stdoutText = binary ? String((stdoutBuffer || Buffer.alloc(0)).toString('utf8')) : String(stdout || '');
        const stderrText = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || '');
        if (error) {
          resolvePromise({
            ok: false,
            timedOut: Boolean(error.killed),
            code: error.code ?? null,
            message: error.message,
            stdout: stdoutText,
            stdoutBuffer,
            stderr: stderrText,
          });
          return;
        }
        resolvePromise({ ok: true, timedOut: false, code: 0, stdout: stdoutText, stdoutBuffer, stderr: stderrText });
      }
    );
  });
}

/** 把 adb 原始失败翻译成用户能读懂的中文原因 */
function describeAdbFailure(result, { serial } = {}) {
  if (!result) return 'ADB 命令执行失败';
  if (result.timedOut) return 'ADB 命令超时（设备可能无响应、正在重启或未授权）';
  const raw = `${result.stderr || ''}\n${result.stdout || ''}`.trim();
  const lower = raw.toLowerCase();
  if (!raw) return 'ADB 命令执行失败（无输出）';
  if (lower.includes('cannot open') && lower.includes('adb.log')) {
    return 'ADB 服务无法创建日志文件（临时目录权限受限），请重启终端后重试';
  }
  if (lower.includes('unauthorized') || lower.includes('authorizing')) {
    return '设备未授权：请在手机上点击"允许 USB 调试"（可勾选"始终允许"），然后刷新设备列表';
  }
  if (lower.includes('more than one device')) {
    return '检测到多台设备，请指定设备序列号（serial）';
  }
  if (lower.includes('device offline')) return '设备处于离线状态：请重新插拔数据线或重启 adb 服务后重试';
  if (
    lower.includes('no devices/emulators found') ||
    lower.includes('no devices found') ||
    lower.includes('device not found') ||
    lower.includes('device \'') ||
    lower.includes('not found')
  ) {
    return serial
      ? `未找到设备 ${serial}：请确认设备已连接且 USB 调试已授权`
      : '未找到已连接设备：请连接手机并开启 USB 调试，或使用无线连接';
  }
  if (lower.includes('cannot connect to daemon') || lower.includes('failed to start daemon') || lower.includes('cannot connect')) {
    return 'ADB 服务未能启动：请检查 5037 端口是否被占用，或重启电脑上的 adb 服务后重试';
  }
  if (lower.includes('monkey aborted') || lower.includes('no activities found')) {
    return '没有找到应用的启动入口，请确认包名正确且应用已安装';
  }
  if (lower.includes('permission denied')) return 'ADB 权限不足：请检查 adb 文件与临时目录权限';
  const line = firstLine(raw).replace(/^\*+\s*/, '');
  return line || 'ADB 命令执行失败';
}

/* ============================== 路径探测 ============================== */

let adbCache = null; // { detect, checkedAtMs }

function candidateToFile(candidate) {
  try {
    const absolute = resolve(candidate);
    if (!existsSync(absolute)) return null;
    const stat = statSync(absolute);
    if (stat.isDirectory()) {
      const inside = join(absolute, adbBinName());
      return existsSync(inside) ? inside : null;
    }
    if (stat.isFile()) return absolute;
  } catch {
    /* 忽略探测失败 */
  }
  return null;
}

function collectAdbCandidates() {
  const list = [];
  const push = (path, source) => {
    if (!path) return;
    list.push({ path: String(path).trim(), source });
  };

  if (process.env.ANS_ADB_PATH) push(process.env.ANS_ADB_PATH, 'ANS_ADB_PATH');
  // 内置 scrcpy 目录（项目根的同级目录）
  push(resolve(config.root, '..', 'scrcpy', SCPY_DIR_NAME, adbBinName()), '内置 scrcpy');

  for (const envKey of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    const value = process.env[envKey];
    if (value) push(join(value, 'platform-tools', adbBinName()), envKey);
  }

  const home = homedir();
  const common =
    process.platform === 'win32'
      ? [
          join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Android', 'Sdk', 'platform-tools', adbBinName()),
          join(home, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', adbBinName()),
          join(process.env.ProgramFiles || 'C:\\Program Files', 'Android', 'platform-tools', adbBinName()),
          'C:\\Android\\platform-tools\\adb.exe',
          'C:\\platform-tools\\adb.exe',
        ]
      : [
          join(home, 'Library', 'Android', 'sdk', 'platform-tools', adbBinName()),
          join(home, 'Android', 'Sdk', 'platform-tools', adbBinName()),
          '/usr/local/bin/adb',
          '/usr/bin/adb',
          '/opt/homebrew/bin/adb',
        ];
  for (const path of common) push(path, '常见 SDK 路径');

  for (const dir of String(process.env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    push(join(dir, adbBinName()), 'PATH');
  }

  // 去重（Windows 路径大小写不敏感）
  const seen = new Set();
  const unique = [];
  for (const item of list) {
    const key = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

/**
 * 探测 adb 可执行文件。
 * @param {boolean} force 是否忽略缓存重新探测
 * @returns {Promise<{available:boolean, ok:boolean, path:string|null, source:string|null, version:string|null, reason?:string, checkedAt:string}>}
 */
export async function detectAdb(force = false) {
  const now = Date.now();
  if (!force && adbCache && now - adbCache.checkedAtMs < ADB_CACHE_TTL_MS) {
    return adbCache.detect;
  }

  for (const candidate of collectAdbCandidates()) {
    const file = candidateToFile(candidate.path);
    if (!file) continue;
    const result = await execAdb(file, ['version'], { timeout: 10_000 });
    const text = `${result.stdout || ''}\n${result.stderr || ''}`;
    if (result.ok && /Android Debug Bridge version/i.test(text)) {
      const match = text.match(/Android Debug Bridge version\s+([^\s]+)/i);
      const detect = {
        available: true,
        ok: true,
        path: file,
        source: candidate.source,
        version: match ? match[1] : null,
        checkedAt: new Date().toISOString(),
      };
      adbCache = { detect, checkedAtMs: now };
      return detect;
    }
  }

  const detect = {
    available: false,
    ok: false,
    path: null,
    source: null,
    version: null,
    reason:
      '未检测到 adb。请把 adb 放到项目同级的 scrcpy 目录（../scrcpy/scrcpy-win64-v5.0.1/adb.exe），' +
      '或设置环境变量 ANS_ADB_PATH 指向 adb 可执行文件，或安装 Android SDK Platform-Tools 并加入 PATH。',
    checkedAt: new Date().toISOString(),
  };
  adbCache = { detect, checkedAtMs: now };
  return detect;
}

/* ============================== 设备列表 / 状态 ============================== */

function parseDevices(stdout) {
  const devices = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('List of devices')) continue;
    const parts = trimmed.split(/\s+/);
    const serial = parts[0];
    if (!serial) continue;
    const state = parts[1] || 'unknown';
    const extra = {};
    for (const token of parts.slice(2)) {
      const index = token.indexOf(':');
      if (index > 0) extra[token.slice(0, index)] = token.slice(index + 1);
    }
    const model = extra.model ? extra.model.replace(/_/g, ' ') : null;
    devices.push({
      serial,
      state,
      stateLabel: DEVICE_STATE_LABELS[state] || state,
      model,
      product: extra.product || null,
      device: extra.device || null,
      usb: extra.usb || null,
      transport: extra.transport || (serial.includes(':') ? 'tcp' : 'usb'),
      label: model || serial,
    });
  }
  return devices;
}

/**
 * 列出当前 adb 可见设备。
 * @returns {Promise<{ok:boolean, devices:Array, adbAvailable?:boolean, adbPath?:string|null, reason?:string, hint?:string}>}
 */
export async function listDevices() {
  const detect = await detectAdb();
  if (!detect.available) {
    return { ok: false, devices: [], adbAvailable: false, adbPath: null, reason: detect.reason };
  }
  let result = await execAdb(detect.path, ['devices', '-l'], { timeout: LIST_TIMEOUT_MS });
  if (!result.ok && /daemon|server version|starting now/i.test(`${result.stderr} ${result.stdout}`)) {
    // adb server 刚启动或端口忙碌时重试一次
    await delay(900);
    result = await execAdb(detect.path, ['devices', '-l'], { timeout: LIST_TIMEOUT_MS });
  }
  if (!result.ok) {
    return {
      ok: false,
      devices: [],
      adbAvailable: true,
      adbPath: detect.path,
      reason: describeAdbFailure(result),
    };
  }
  const devices = parseDevices(result.stdout);
  const unauthorized = devices.filter((item) => item.state === 'unauthorized');
  return {
    ok: true,
    devices,
    adbAvailable: true,
    adbPath: detect.path,
    hint: unauthorized.length
      ? `有 ${unauthorized.length} 台设备未授权：请在手机上点击"允许 USB 调试"`
      : undefined,
  };
}

/** 局域网可访问地址（手机访问用），私有网段优先 */
export function getLanUrls() {
  const urls = new Set();
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list || []) {
      if (!info) continue;
      const family = info.family;
      if (family !== 'IPv4' && family !== 4) continue;
      if (info.internal) continue;
      if (/^169\.254\./.test(info.address)) continue;
      urls.add(`http://${info.address}:${config.port}`);
    }
  }
  const rank = (url) => {
    const ip = url.replace(/^http:\/\//, '').replace(/:\d+$/, '');
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    return 3;
  };
  return [...urls].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** 手机连接/调试引导文案（中文） */
function buildGuide(adbAvailable) {
  return {
    title: '手机连接指南',
    adbAvailable,
    adbNotFound: adbAvailable
      ? null
      : '未检测到 adb：请把 adb.exe 放到 ../scrcpy/scrcpy-win64-v5.0.1/，或设置环境变量 ANS_ADB_PATH，或安装 Android SDK Platform-Tools 并加入 PATH 后点击"刷新设备"。',
    usbSteps: [
      '用支持数据传输的 USB 数据线把手机连到电脑（纯充电线可能无法被识别）。',
      '手机打开「设置 → 关于手机」，连续点击「版本号」7 次，开启开发者选项。',
      '进入「设置 → 系统 → 开发者选项」，打开「USB 调试」。',
      '手机弹出「允许 USB 调试吗？」时点击「允许」（建议勾选"始终允许来自这台计算机"）。',
      '回到本页点击「刷新设备」；或在电脑终端执行 adb devices 确认设备状态为 device。',
    ],
    wirelessSteps: [
      '先用 USB 连接手机并在手机上允许调试（首次授权必须通过 USB）。',
      '在电脑终端执行 adb tcpip 5555，让手机开启无线调试端口。',
      '确认手机与电脑连接同一个 Wi-Fi，在手机「设置 → WLAN → 当前网络」查看 IP 地址。',
      '在本页「无线连接」输入「手机IP:5555」（例如 192.168.1.8:5555），点击连接。',
      '连接成功后可以拔掉 USB；Android 11+ 也可以使用「无线调试 → 配对码配对」，但配对需在终端执行 adb pair。',
    ],
    tips: [
      '手机与电脑必须处于同一个局域网，且路由器未开启 AP 隔离。',
      '如果手机端提示未授权，请重新插拔数据线并在手机上确认授权弹窗。',
      'adb server 默认使用 5037 端口；若被其他手机助手占用，请先关闭它们。',
      '本服务只建议在本机或可信局域网内使用，请勿把 ADB 暴露到公网。',
    ],
    noDeviceHint: '当前没有已连接的设备。按上面的 USB 调试步骤连接手机，或在右侧使用无线连接。',
  };
}

/**
 * 设备总状态（GET /api/devices/status 的数据源）。
 * @param {{refresh?:boolean}} options refresh=true 时强制重新探测 adb 路径
 */
export async function getAdbStatus({ refresh = false } = {}) {
  const detect = await detectAdb(Boolean(refresh));
  let devices = [];
  let devicesOk = false;
  let deviceReason = null;
  let hint = null;

  if (detect.available) {
    const listed = await listDevices();
    devices = listed.devices || [];
    devicesOk = Boolean(listed.ok);
    if (listed.ok) hint = listed.hint || null;
    else deviceReason = listed.reason || null;
  }

  return {
    adbAvailable: detect.available,
    adbPath: detect.path,
    adbSource: detect.source,
    adbVersion: detect.version,
    adbReason: detect.available ? null : detect.reason,
    devices,
    devicesOk,
    hint,
    reason: detect.available ? deviceReason : detect.reason,
    lanUrls: getLanUrls(),
    localUrl: `http://127.0.0.1:${config.port}`,
    platform: process.platform,
    guide: buildGuide(detect.available),
    checkedAt: new Date().toISOString(),
  };
}

/* ============================== 设备操作 ============================== */

/** 通过 adb shell 执行一个设备端命令（参数仍为数组，不经由本地 shell） */
async function shell(serial, argv, { timeout = CMD_TIMEOUT_MS } = {}) {
  const detect = await detectAdb();
  if (!detect.available) return { ok: false, reason: detect.reason };
  const result = await execAdb(detect.path, ['-s', serial, 'shell', ...argv], { timeout });
  if (!result.ok) return { ok: false, reason: describeAdbFailure(result, { serial }) };
  const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (/Exception occurred|SecurityException|java\.lang\.\w*Exception|^Error:/im.test(output)) {
    return { ok: false, reason: firstLine(output) || '设备端命令执行失败' };
  }
  return { ok: true, output };
}

/**
 * 截屏，返回 PNG Buffer。
 * @param {string} serial
 * @returns {Promise<{ok:boolean, buffer?:Buffer, mime:'image/png', bytes?:number, serial?:string, at?:string, reason?:string}>}
 */
export async function screenshot(serial) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, mime: 'image/png', reason: target.reason };
  const detect = await detectAdb();
  if (!detect.available) return { ok: false, mime: 'image/png', reason: detect.reason };

  let result = await execAdb(detect.path, ['-s', target.serial, 'exec-out', 'screencap', '-p'], {
    timeout: SCREENSHOT_TIMEOUT_MS,
    binary: true,
  });
  let buffer = result.ok ? result.stdoutBuffer : null;

  if (!isPngBuffer(buffer)) {
    // 兼容老设备/老 adb：shell 方式 + CRLF 修正
    const fallback = await execAdb(detect.path, ['-s', target.serial, 'shell', 'screencap', '-p'], {
      timeout: SCREENSHOT_TIMEOUT_MS,
      binary: true,
    });
    if (fallback.ok) buffer = normalizeShellPng(fallback.stdoutBuffer);
    if (!isPngBuffer(buffer) && !result.ok) {
      return { ok: false, mime: 'image/png', reason: describeAdbFailure(result, { serial: target.serial }) };
    }
  }
  if (!isPngBuffer(buffer)) {
    return {
      ok: false,
      mime: 'image/png',
      reason: '截图数据不是有效的 PNG（设备可能处于锁屏安全界面、屏幕关闭或系统限制截屏）',
    };
  }
  return {
    ok: true,
    mime: 'image/png',
    buffer,
    bytes: buffer.length,
    serial: target.serial,
    at: new Date().toISOString(),
  };
}

/** 点击屏幕坐标 */
export async function tap(serial, x, y) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const px = toInt(x);
  const py = toInt(y);
  if (px === null || py === null) return { ok: false, reason: '点击坐标必须是整数' };
  if (px < 0 || py < 0 || px > 200_000 || py > 200_000) return { ok: false, reason: '点击坐标超出合理范围' };
  const result = await shell(target.serial, ['input', 'tap', String(px), String(py)]);
  return result.ok ? { ok: true, detail: `已点击 (${px}, ${py})` } : { ok: false, reason: result.reason };
}

/** 滑动（从 x1,y1 到 x2,y2，durationMs 默认 300） */
export async function swipe(serial, x1, y1, x2, y2, durationMs = 300) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const values = [x1, y1, x2, y2].map(toInt);
  if (values.some((v) => v === null)) return { ok: false, reason: '滑动坐标必须是整数' };
  if (values.some((v) => v < 0 || v > 200_000)) return { ok: false, reason: '滑动坐标超出合理范围' };
  const [sx, sy, ex, ey] = values;
  let duration = toInt(durationMs);
  if (duration === null) duration = 300;
  duration = Math.min(Math.max(duration, 50), 10_000);
  const result = await shell(target.serial, [
    'input',
    'swipe',
    String(sx),
    String(sy),
    String(ex),
    String(ey),
    String(duration),
  ]);
  return result.ok
    ? { ok: true, detail: `已滑动 (${sx},${sy}) → (${ex},${ey})，${duration}ms` }
    : { ok: false, reason: result.reason };
}

/**
 * 把文本转义成 Android `input text` 能接受的形式。
 * 空格用 %s 表示；本地 shell 不会参与；设备端 sh 由反斜杠转义特殊字符。
 */
function escapeInputText(text) {
  let out = '';
  for (const char of text) {
    if (char === ' ') out += '%s';
    else if (/[A-Za-z0-9,._+@%:/=-]/.test(char)) out += char;
    else out += '\\' + char;
  }
  return out;
}

/** 输入文本（Android input 命令限制：仅 ASCII） */
export async function inputText(serial, text) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const raw = String(text ?? '');
  if (!raw) return { ok: false, reason: '输入文本不能为空' };
  if (raw.length > MAX_TEXT_LENGTH) return { ok: false, reason: `输入文本过长（最多 ${MAX_TEXT_LENGTH} 个字符）` };
  if (/[\r\n\t]/.test(raw)) return { ok: false, reason: '暂不支持换行或制表符，请分段输入' };
  if (/[^\x20-\x7E]/.test(raw)) {
    return {
      ok: false,
      reason: 'ADB 输入仅支持 ASCII 字符；中文/emoji 请直接在手机上用输入法输入',
    };
  }
  const result = await shell(target.serial, ['input', 'text', escapeInputText(raw)]);
  return result.ok ? { ok: true, detail: `已输入 ${raw.length} 个字符` } : { ok: false, reason: result.reason };
}

/** 发送按键事件；支持按键名、中文别名、数字 keycode；'unlock' 会依次发送唤醒+菜单 */
export async function keyEvent(serial, key) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const name = String(key ?? '').trim();
  if (!name) return { ok: false, reason: '缺少按键名或 keycode' };

  if (name.toLowerCase() === 'unlock') {
    const wake = await shell(target.serial, ['input', 'keyevent', '224']);
    if (!wake.ok) return { ok: false, reason: wake.reason };
    await delay(350);
    const menu = await shell(target.serial, ['input', 'keyevent', '82']);
    if (!menu.ok) return { ok: false, reason: menu.reason };
    return { ok: true, detail: '已尝试唤醒并解锁（唤醒键 + 菜单键）' };
  }

  let code = KEY_MAP[name] ?? KEY_MAP[name.toLowerCase()];
  if (code === undefined && /^\d{1,3}$/.test(name)) {
    const numeric = Number(name);
    if (numeric >= 0 && numeric <= 999) code = numeric;
  }
  if (code === undefined) {
    return {
      ok: false,
      reason: `不支持的按键：${truncate(name, 40)}（可用：back/home/recents/menu/power/wake/enter/delete/tab/volume_up/volume_down 或数字 keycode）`,
    };
  }
  const result = await shell(target.serial, ['input', 'keyevent', String(code)]);
  return result.ok ? { ok: true, detail: `已发送按键 ${name}（keycode ${code}）` } : { ok: false, reason: result.reason };
}

/**
 * 按包名启动应用。
 * @param {string} app Android 包名，例如 com.android.settings（也支持别名 settings/设置）
 */
export async function openApp(serial, app) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  let packageName = String(app ?? '').trim();
  if (!packageName) return { ok: false, reason: '请提供应用包名（例如 com.android.settings）' };
  if (packageName.length > 200) return { ok: false, reason: '应用包名过长' };
  const alias = APP_ALIASES[packageName] ?? APP_ALIASES[packageName.toLowerCase()];
  if (alias) packageName = alias;
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(packageName)) {
    return {
      ok: false,
      reason: `请填写 Android 应用包名（例如 com.android.settings），「${truncate(packageName, 40)}」不是有效包名；应用显示名称无法直接启动`,
    };
  }
  const result = await shell(
    target.serial,
    ['monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
    { timeout: 15_000 }
  );
  if (!result.ok) return { ok: false, reason: result.reason };
  const output = result.output || '';
  if (/Events injected:\s*1/.test(output)) return { ok: true, detail: `已启动应用 ${packageName}` };
  if (/No activities found|aborted|Error/i.test(output)) {
    return { ok: false, reason: `没有找到应用「${packageName}」的启动入口，请确认包名正确且应用已安装` };
  }
  return { ok: true, detail: `已向设备发送启动指令：${packageName}` };
}

/** 在手机浏览器打开链接 */
export async function launchUrl(serial, url) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const raw = String(url ?? '').trim();
  if (!raw) return { ok: false, reason: '缺少要打开的链接' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: '链接格式不正确，请以 http:// 或 https:// 开头' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: '只支持 http/https 链接' };
  }
  const href = parsed.href;
  if (href.length > 2048) return { ok: false, reason: '链接过长（最多 2048 字符）' };
  if (/['"\\\s]/.test(href)) return { ok: false, reason: '链接包含不支持的字符（引号或空白）' };

  const result = await shell(target.serial, ['am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${href}'`]);
  if (!result.ok) return { ok: false, reason: result.reason };
  if (/Error type|Activity not started|Exception/i.test(result.output || '')) {
    return { ok: false, reason: `手机未能打开该链接：${truncate(firstLine(result.output), 100)}` };
  }
  return { ok: true, detail: '已在手机浏览器打开链接' };
}

/** 无线连接（host:port，省略端口默认 5555） */
export async function connect(hostPort) {
  const raw = String(hostPort ?? '').trim();
  if (!raw) return { ok: false, reason: '请提供手机地址（例如 192.168.1.8:5555）' };
  let target = raw;
  if (!target.includes(':')) {
    if (!/^[A-Za-z0-9.-]+$/.test(target)) {
      return { ok: false, reason: '地址格式不正确，应为 IP:端口（例如 192.168.1.8:5555）' };
    }
    target = `${target}:5555`;
  }
  if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(target)) {
    return { ok: false, reason: '地址格式不正确，应为 IP:端口（例如 192.168.1.8:5555）' };
  }
  const port = Number(target.split(':').pop());
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return { ok: false, reason: '端口号必须在 1-65535 之间' };

  const detect = await detectAdb();
  if (!detect.available) return { ok: false, target, reason: detect.reason };
  const result = await execAdb(detect.path, ['connect', target], { timeout: CONNECT_TIMEOUT_MS });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (/connected to/i.test(output)) return { ok: true, target, serial: target, detail: `已连接 ${target}` };
  if (/already connected to/i.test(output)) return { ok: true, target, serial: target, detail: `${target} 已处于连接状态` };

  let reason = describeAdbFailure(result, { serial: target });
  if (/failed to connect|unable to connect|connection refused|cannot connect|timeout/i.test(output)) {
    reason =
      `无法连接 ${target}：请确认手机与电脑在同一 Wi-Fi、已先通过 USB 执行 adb tcpip 5555 开启无线调试，` +
      '并检查手机防火墙/路由器是否隔离了设备。';
  }
  return { ok: false, target, reason };
}

/** 断开无线连接 */
export async function disconnect(serial) {
  const raw = String(serial ?? '').trim();
  if (!raw) return { ok: false, reason: '请提供要断开的无线设备地址（IP:端口）' };
  if (!raw.includes(':')) {
    return { ok: false, reason: '只能断开无线连接（IP:端口）；USB 设备请直接拔线' };
  }
  if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(raw)) return { ok: false, reason: '无线设备地址格式不正确（应为 IP:端口）' };

  const detect = await detectAdb();
  if (!detect.available) return { ok: false, reason: detect.reason };
  const result = await execAdb(detect.path, ['disconnect', raw], { timeout: 10_000 });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (/disconnected/i.test(output)) return { ok: true, detail: `已断开 ${raw}` };
  if (/no such device|not found/i.test(output)) return { ok: true, detail: `${raw} 当前未连接` };
  return { ok: false, reason: describeAdbFailure(result, { serial: raw }) };
}

/* ============================== 设备信息 ============================== */

function parseGetprop(stdout) {
  const map = new Map();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const match = line.match(/^\[([^\]]+)\]:\s*\[(.*)\]$/);
    if (match) map.set(match[1], match[2]);
  }
  return map;
}

function parseWmSize(stdout) {
  const text = String(stdout || '');
  const physical = text.match(/Physical size:\s*(\d+)x(\d+)/i);
  const override = text.match(/Override size:\s*(\d+)x(\d+)/i);
  const toSize = (match) => (match ? { width: Number(match[1]), height: Number(match[2]) } : null);
  const physicalSize = toSize(physical);
  const overrideSize = toSize(override);
  const active = overrideSize || physicalSize;
  if (!active) return { width: null, height: null, physical: null, override: null, raw: firstLine(text) };
  return { width: active.width, height: active.height, physical: physicalSize, override: overrideSize };
}

function parseBattery(stdout) {
  const text = String(stdout || '');
  const levelMatch = text.match(/level:\s*(\d+)/i);
  const statusMatch = text.match(/status:\s*(\d+)/i);
  const status = statusMatch ? Number(statusMatch[1]) : null;
  const statusLabel = { 1: '未知', 2: '充电中', 3: '放电中', 4: '未充电', 5: '已充满' }[status] || '未知';
  const power = text.match(/^(AC|USB|Wireless)\s+powered:\s*true/im);
  const temperatureMatch = text.match(/temperature:\s*(\d+)/i);
  return {
    level: levelMatch ? Number(levelMatch[1]) : null,
    status,
    statusLabel,
    charging: Boolean(power) || status === 2 || status === 5,
    temperatureC: temperatureMatch ? Number(temperatureMatch[1]) / 10 : null,
  };
}

function parseCurrentApp(stdout) {
  const text = String(stdout || '');
  const patterns = [
    /(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*?\s([A-Za-z][A-Za-z0-9_.]*)\/([A-Za-z0-9_.$]+)/,
    /mCurrentFocus=Window\{[^}]*?\s([A-Za-z][A-Za-z0-9_.]*)\/([A-Za-z0-9_.$]+)/,
    /mFocusedApp=[^\n]*?\s([A-Za-z][A-Za-z0-9_.]*)\/([A-Za-z0-9_.$]+)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return { package: match[1], activity: match[2], label: `${match[1]}/${match[2]}` };
  }
  return null;
}

/**
 * 读取设备详细信息。
 * @param {string} serial
 */
export async function deviceInfo(serial) {
  const target = validateSerial(serial);
  if (!target.ok) return { ok: false, reason: target.reason };
  const detect = await detectAdb();
  if (!detect.available) return { ok: false, reason: detect.reason };
  const s = target.serial;

  const [propsResult, sizeResult, batteryResult, activityResult, densityResult] = await Promise.all([
    execAdb(detect.path, ['-s', s, 'shell', 'getprop'], { timeout: 15_000 }),
    execAdb(detect.path, ['-s', s, 'shell', 'wm', 'size'], { timeout: 10_000 }),
    execAdb(detect.path, ['-s', s, 'shell', 'dumpsys', 'battery'], { timeout: 10_000 }),
    execAdb(detect.path, ['-s', s, 'shell', 'dumpsys', 'activity', 'activities'], { timeout: 20_000 }),
    execAdb(detect.path, ['-s', s, 'shell', 'wm', 'density'], { timeout: 10_000 }),
  ]);

  if (!propsResult.ok) {
    return { ok: false, serial: s, reason: describeAdbFailure(propsResult, { serial: s }) };
  }

  const props = parseGetprop(propsResult.stdout);
  const densityMatch = String(densityResult.stdout || '').match(/Physical density:\s*(\d+)/i);
  const overrideDensity = String(densityResult.stdout || '').match(/Override density:\s*(\d+)/i);

  let currentApp = activityResult.ok ? parseCurrentApp(activityResult.stdout) : null;
  let windowResult = null;
  if (!currentApp) {
    windowResult = await execAdb(detect.path, ['-s', s, 'shell', 'dumpsys', 'window'], { timeout: 15_000 });
    if (windowResult.ok) currentApp = parseCurrentApp(windowResult.stdout);
  }

  const wmSize = sizeResult.ok ? parseWmSize(sizeResult.stdout) : { width: null, height: null, physical: null, override: null, raw: null };
  const battery = batteryResult.ok ? parseBattery(batteryResult.stdout) : null;

  return {
    ok: true,
    serial: s,
    model: props.get('ro.product.model') || null,
    brand: props.get('ro.product.brand') || null,
    manufacturer: props.get('ro.product.manufacturer') || null,
    device: props.get('ro.product.device') || null,
    androidVersion: props.get('ro.build.version.release') || null,
    sdk: props.get('ro.build.version.sdk') ? Number(props.get('ro.build.version.sdk')) : null,
    wmSize,
    density: densityMatch ? Number(densityMatch[1]) : null,
    overrideDensity: overrideDensity ? Number(overrideDensity[1]) : null,
    battery,
    currentApp,
    checkedAt: new Date().toISOString(),
  };
}

/* ============================== 导出汇总 ============================== */

export default {
  detectAdb,
  getAdbStatus,
  listDevices,
  screenshot,
  tap,
  swipe,
  inputText,
  keyEvent,
  openApp,
  launchUrl,
  deviceInfo,
  connect,
  disconnect,
  getLanUrls,
};
