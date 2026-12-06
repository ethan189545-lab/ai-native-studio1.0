/**
 * devices.mjs — 手机控制 REST 路由（CONTRACT §4 · T5 devices）。
 *
 *   GET  /api/devices/status                  → 设备总状态（adb 可用性/路径/版本/设备列表/局域网地址/引导）
 *   POST /api/devices/refresh                 → 强制重新探测 adb 并刷新设备列表（返回同 status）
 *   POST /api/devices/connect                 → { host?, port?, serial? } 无线连接（adb connect）
 *   GET  /api/devices/:serial/info            → 设备详细信息系统（wmSize/model/brand/androidVersion/battery/currentApp）
 *   GET  /api/devices/:serial/screenshot      → PNG 二进制；失败返回 JSON {ok:false,error}
 *   POST /api/devices/:serial/action          → { action, params } 远程操作
 *
 * 约定：
 *  - 查询类接口（status/refresh/info）用 200 + ok 字段表达业务状态；
 *  - 设备不可用（无 adb/无设备/未授权）等外部状态错误返回非 2xx + { ok:false, error:'中文原因' }；
 *  - 参数错误返回 400 + { error }。绝不回传任何密钥（本模块不接触模型 Key）。
 */

import {
  getAdbStatus,
  deviceInfo,
  screenshot,
  tap,
  swipe,
  inputText,
  keyEvent,
  openApp,
  launchUrl,
  connect,
} from '../devices/adb.mjs';

const ACTIONS = new Set([
  'tap',
  'swipe',
  'text',
  'key',
  'open_app',
  'open_url',
  'home',
  'back',
  'recents',
  'wake',
  'unlock',
]);

/** 构造带 HTTP 状态码的 JSON 错误（http.mjs 会自动识别 __status） */
function fail(status, message, extra = {}) {
  return { __status: status, ok: false, error: message, ...extra };
}

/** 设备序列号基础校验（真正的注入防护在 adb.mjs 里用参数数组 + 校验完成） */
function readSerial(raw) {
  const serial = String(raw ?? '').trim();
  if (!serial) return { ok: false, status: 400, error: '缺少设备序列号' };
  if (serial.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(serial)) {
    return { ok: false, status: 400, error: '设备序列号格式不正确' };
  }
  return { ok: true, serial };
}

/** 根据 ADB 失败原因挑选合适的 HTTP 状态码 */
function classifyReason(reason) {
  const text = String(reason || '');
  if (/未授权|unauthorized|允许 USB 调试/i.test(text)) return 403;
  if (/未找到设备|not found|没有找到设备/i.test(text)) return 404;
  if (/未检测到 adb|ADB 服务|adb server|超时|离线|连接.*失败/i.test(text)) return 503;
  // 参数/输入层面的问题统一 400：空、过长、格式不对、不支持等
  if (/缺少|不能为空|过长|超出|格式不正确|不是有效|不支持|请提供|请输入|必须/.test(text)) return 400;
  return 500;
}

function actionFailure(serial, action, reason) {
  return fail(classifyReason(reason), reason, { serial, action });
}

export default function register(api) {
  /* ---------------- 状态 / 刷新 ---------------- */

  api.get('/api/devices/status', async () => {
    return getAdbStatus();
  });

  api.post('/api/devices/refresh', async () => {
    return getAdbStatus({ refresh: true });
  });

  /* ---------------- 无线连接 ---------------- */

  api.post('/api/devices/connect', async (ctx) => {
    const body = ctx.body || {};
    let target = '';
    if (body.serial) target = String(body.serial);
    else if (body.target) target = String(body.target);
    else if (body.hostPort) target = String(body.hostPort);
    else if (body.host) {
      const host = String(body.host).trim();
      const port = body.port === undefined || body.port === null || body.port === '' ? '' : String(body.port);
      target = port ? `${host}:${port}` : host;
    }
    target = target.trim();
    if (!target) {
      return fail(400, '请提供手机地址：host + port，或直接的「IP:端口」（例如 192.168.1.8:5555）');
    }
    const result = await connect(target);
    if (!result.ok) {
      // 设备侧网络不通（adb connect 失败）归为 502；参数/环境问题交给 classifyReason
      const status = /无法连接|failed to connect|Connection refused/i.test(result.reason || '')
        ? 502
        : classifyReason(result.reason);
      return fail(status, result.reason, { target: result.target || target });
    }
    return { ok: true, detail: result.detail, target: result.target, serial: result.serial };
  });

  /* ---------------- 设备信息 ---------------- */

  api.get('/api/devices/:serial/info', async (ctx) => {
    const check = readSerial(ctx.params.serial);
    if (!check.ok) return fail(check.status, check.error);
    const info = await deviceInfo(check.serial);
    if (!info.ok) return fail(classifyReason(info.reason), info.reason, { serial: check.serial });
    return info;
  });

  /* ---------------- 截图（PNG 二进制） ---------------- */

  api.get('/api/devices/:serial/screenshot', async (ctx) => {
    const check = readSerial(ctx.params.serial);
    if (!check.ok) return fail(check.status, check.error);
    const shot = await screenshot(check.serial);
    if (!shot.ok) {
      return fail(classifyReason(shot.reason), shot.reason, { serial: check.serial });
    }
    const { res } = ctx;
    const headers = {
      'Content-Type': shot.mime || 'image/png',
      'Content-Length': shot.buffer.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      'X-Screenshot-At': shot.at || new Date().toISOString(),
      'X-Device-Serial': check.serial,
    };
    res.writeHead(200, headers);
    res.end(shot.buffer);
    return undefined; // 已自行响应，http.mjs 不再写 JSON
  });

  /* ---------------- 设备操作 ---------------- */

  api.post('/api/devices/:serial/action', async (ctx) => {
    const check = readSerial(ctx.params.serial);
    if (!check.ok) return fail(check.status, check.error);
    const serial = check.serial;
    const body = ctx.body || {};
    const action = String(body.action || '').trim().toLowerCase();
    const params = body.params && typeof body.params === 'object' ? body.params : {};

    if (!action) return fail(400, '缺少 action 参数');
    if (!ACTIONS.has(action)) {
      return fail(400, `不支持的操作：${action}（可用：${[...ACTIONS].join('/')}）`);
    }

    let result;
    switch (action) {
      case 'tap': {
        if (params.x === undefined || params.y === undefined) return fail(400, '点击操作需要 params.x 与 params.y');
        result = await tap(serial, params.x, params.y);
        break;
      }
      case 'swipe': {
        if ([params.x1, params.y1, params.x2, params.y2].some((value) => value === undefined)) {
          return fail(400, '滑动操作需要 params.x1 / y1 / x2 / y2');
        }
        result = await swipe(serial, params.x1, params.y1, params.x2, params.y2, params.duration ?? 300);
        break;
      }
      case 'text': {
        if (typeof params.text !== 'string' || !params.text) return fail(400, '请输入要发送到手机的文本（params.text）');
        result = await inputText(serial, params.text);
        break;
      }
      case 'key': {
        if (params.key === undefined && params.keycode === undefined) {
          return fail(400, '按键操作需要 params.key（按键名或数字 keycode）');
        }
        result = await keyEvent(serial, params.key ?? params.keycode);
        break;
      }
      case 'open_app': {
        const app = params.app ?? params.package;
        if (!app) return fail(400, '打开应用需要 params.app（Android 应用包名）');
        result = await openApp(serial, app);
        break;
      }
      case 'open_url': {
        if (!params.url) return fail(400, '打开链接需要 params.url');
        result = await launchUrl(serial, params.url);
        break;
      }
      case 'home':
        result = await keyEvent(serial, 'home');
        break;
      case 'back':
        result = await keyEvent(serial, 'back');
        break;
      case 'recents':
        result = await keyEvent(serial, 'recents');
        break;
      case 'wake':
        result = await keyEvent(serial, 'wake');
        break;
      case 'unlock':
        result = await keyEvent(serial, 'unlock');
        break;
      default:
        return fail(400, `不支持的操作：${action}`);
    }

    if (!result || !result.ok) {
      return actionFailure(serial, action, result?.reason || '操作执行失败');
    }
    return { ok: true, serial, action, detail: result.detail || '操作已执行' };
  });
}
