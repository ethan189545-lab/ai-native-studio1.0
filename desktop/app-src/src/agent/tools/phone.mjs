/**
 * phone.mjs — 手机控制工具（T5 devices 模块的 ADB 桥）。
 *
 * T5 契约（src/devices/adb.mjs）：
 *   detectAdb(force) / getAdbStatus({refresh}) / listDevices() / deviceInfo(serial)
 *   screenshot(serial) -> {ok, buffer, mime, bytes}
 *   tap(serial,x,y) / swipe(serial,x1,y1,x2,y2,durationMs) / inputText(serial,text)
 *   keyEvent(serial,key) / openApp(serial,package) / launchUrl(serial,url) / connect / disconnect
 *   所有函数不抛异常，失败返回 {ok:false, reason}。
 *
 * 本文件用动态 import + try/catch 优雅降级：T5 模块未就绪时工具返回可读提示，不阻塞 Agent 运行。
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../../config.mjs';
import { db, COLLECTIONS } from '../../db.mjs';
import { newId } from '../../store.mjs';
import { appendAudit } from '../../audit.mjs';
import { truncate } from '../util.mjs';

const ADB_MODULE_PATH = '../../devices/adb.mjs';
let adbCache = null;

async function loadAdb() {
  if (adbCache !== null) return adbCache;
  try {
    adbCache = await import(ADB_MODULE_PATH);
  } catch {
    adbCache = false;
  }
  return adbCache;
}

function notReady() {
  return {
    ok: false,
    error:
      '手机控制模块尚未就绪（src/devices/adb.mjs 不可用）。请确认设备模块已加载，并在「手机」页面检查 ADB 环境与 USB 调试。',
  };
}

function failure(result) {
  return { ok: false, error: result?.reason || '手机操作失败（设备可能未连接）' };
}

async function resolveSerial(mod, serial) {
  if (serial) return { serial: String(serial) };
  try {
    const result = await mod.listDevices();
    const devices = Array.isArray(result?.devices) ? result.devices : [];
    if (!devices.length) {
      return {
        error:
          '未检测到已连接的安卓设备。请先用 USB 连接手机、开启「开发者选项 → USB 调试」，或在「手机」页面用无线调试连接。',
      };
    }
    const ready = devices.find((d) => d.state === 'device') || devices[0];
    return { serial: ready.serial };
  } catch (err) {
    return { error: `读取设备列表失败：${err.message}` };
  }
}

function auditPhone(ctx, action, target, detail, risk = 'medium') {
  try {
    appendAudit({
      actor: 'agent',
      action,
      target: target || '',
      detail: truncate(detail, 300),
      risk,
      runId: ctx?.runId || null,
    });
  } catch {
    /* ignore */
  }
}

async function saveScreenshot(buffer, serial) {
  const uploadId = newId('upl');
  const fileName = `${uploadId}.png`;
  const absolutePath = join(config.uploadsDir, fileName);
  await writeFile(absolutePath, buffer);
  const url = `/uploads/${fileName}`;
  try {
    db.collection(COLLECTIONS.uploads).insert({
      id: uploadId,
      name: `手机截图-${serial || 'device'}.png`,
      mime: 'image/png',
      size: buffer.length,
      path: absolutePath,
      url,
      kind: 'image',
    });
  } catch (err) {
    console.warn(`[phone] 截图记录写入失败: ${err.message}`);
  }
  return { uploadId, url };
}

export const phoneTools = [
  {
    name: 'phone_devices',
    title: '查看手机设备',
    risk: 'read',
    description:
      '查看 ADB 状态与已连接的安卓设备列表（序列号/型号/状态）。操作手机前先调用它确认设备是否在线。',
    params: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '是否重新探测 ADB 状态，默认 false' },
      },
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      try {
        const status = await mod.getAdbStatus({ refresh: args.refresh === true });
        const devices = Array.isArray(status?.devices) ? status.devices : [];
        return {
          ok: Boolean(status?.adbAvailable) && devices.length > 0,
          adbAvailable: Boolean(status?.adbAvailable),
          adbPath: status?.adbPath || null,
          adbVersion: status?.adbVersion || null,
          devices: devices.map((d) => ({
            serial: d.serial,
            state: d.state,
            model: d.model || d.device || d.label || '',
            label: d.label || d.model || d.serial,
          })),
          localUrl: status?.localUrl || null,
          lanUrls: status?.lanUrls || null,
          guide: status?.guide || null,
          error:
            !status?.adbAvailable
              ? status?.reason || 'ADB 不可用，请检查是否安装 adb 或手机是否连接'
              : devices.length === 0
                ? 'ADB 可用，但没有已连接的设备：请用 USB 连接并开启 USB 调试'
                : undefined,
        };
      } catch (err) {
        return { ok: false, error: `读取设备状态失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_screenshot',
    title: '手机截图',
    risk: 'read',
    description:
      '截取安卓手机当前屏幕，保存为本地图片并返回 URL。用于观察界面后再决定点击坐标（坐标基于截图分辨率）。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
      },
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      try {
        const result = await mod.screenshot(target.serial);
        if (!result?.ok || !result.buffer) return failure(result);
        const saved = await saveScreenshot(Buffer.from(result.buffer), target.serial);
        return {
          ok: true,
          serial: target.serial,
          url: saved.url,
          uploadId: saved.uploadId,
          bytes: result.bytes || result.buffer.length,
          markdown: `![手机截图](${saved.url})`,
        };
      } catch (err) {
        return { ok: false, error: `截图失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_info',
    title: '查看手机信息',
    risk: 'read',
    description: '读取手机型号、安卓版本、屏幕分辨率、电量、当前前台应用等信息，便于决定后续操作。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
      },
    },
    async execute(args = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      try {
        const info = await mod.deviceInfo(target.serial);
        if (!info?.ok) return failure(info);
        return { ok: true, ...info };
      } catch (err) {
        return { ok: false, error: `读取设备信息失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_tap',
    title: '点击手机屏幕',
    risk: 'medium',
    description:
      '点击手机屏幕上的坐标（基于截图原始分辨率；需要先截图确认目标位置）。属于会改变手机状态的操作，需人工审批。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
        x: { type: 'integer', description: '横坐标（像素）' },
        y: { type: 'integer', description: '纵坐标（像素）' },
      },
      required: ['x', 'y'],
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      const x = Number(args.x);
      const y = Number(args.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'x/y 必须是数字坐标' };
      try {
        const result = await mod.tap(target.serial, Math.round(x), Math.round(y));
        if (!result?.ok) return failure(result);
        auditPhone(ctx, 'phone.tap', target.serial, `点击 (${x}, ${y})`, 'medium');
        return { ok: true, serial: target.serial, detail: result.detail || `已点击 (${x}, ${y})` };
      } catch (err) {
        return { ok: false, error: `点击失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_swipe',
    title: '滑动手机屏幕',
    risk: 'medium',
    description: '在手机屏幕上从起点滑动到终点（坐标基于截图原始分辨率）。会改变手机状态，需人工审批。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
        x1: { type: 'integer', description: '起点 x' },
        y1: { type: 'integer', description: '起点 y' },
        x2: { type: 'integer', description: '终点 x' },
        y2: { type: 'integer', description: '终点 y' },
        duration: { type: 'integer', description: '滑动时长毫秒，默认 300' },
      },
      required: ['x1', 'y1', 'x2', 'y2'],
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      const nums = ['x1', 'y1', 'x2', 'y2'].map((k) => Number(args[k]));
      if (nums.some((n) => !Number.isFinite(n))) return { ok: false, error: 'x1/y1/x2/y2 必须是数字坐标' };
      try {
        const result = await mod.swipe(target.serial, ...nums.map(Math.round), Number(args.duration) || 300);
        if (!result?.ok) return failure(result);
        auditPhone(ctx, 'phone.swipe', target.serial, `滑动 (${nums[0]},${nums[1]}) -> (${nums[2]},${nums[3]})`, 'medium');
        return { ok: true, serial: target.serial, detail: result.detail || '已滑动' };
      } catch (err) {
        return { ok: false, error: `滑动失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_text',
    title: '手机输入文本',
    risk: 'medium',
    description:
      '向手机当前聚焦的输入框输入文本。注意 Android input 命令只支持 ASCII（中文会失败并返回原因）。会改变手机状态，需人工审批。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
        text: { type: 'string', description: '要输入的文本（英文/数字/符号）' },
      },
      required: ['text'],
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      const text = String(args.text ?? '');
      if (!text) return { ok: false, error: 'text 不能为空' };
      try {
        const result = await mod.inputText(target.serial, text);
        if (!result?.ok) return failure(result);
        auditPhone(ctx, 'phone.text', target.serial, `输入 ${text.length} 字符`, 'medium');
        return { ok: true, serial: target.serial, detail: result.detail || '已输入文本' };
      } catch (err) {
        return { ok: false, error: `输入失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_key',
    title: '手机按键',
    risk: 'medium',
    description:
      '发送安卓按键事件：back/home/recents/wake/unlock/power/enter/menu，或数字 keycode。会改变手机状态，需人工审批。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
        key: {
          type: 'string',
          description: '按键名：back/home/recents/wake/unlock/power/enter/menu 或数字 keycode',
        },
      },
      required: ['key'],
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      const key = String(args.key || '').trim();
      if (!key) return { ok: false, error: 'key 不能为空' };
      try {
        const result = await mod.keyEvent(target.serial, key);
        if (!result?.ok) return failure(result);
        auditPhone(ctx, 'phone.key', target.serial, `按键 ${key}`, 'medium');
        return { ok: true, serial: target.serial, detail: result.detail || `已发送按键 ${key}` };
      } catch (err) {
        return { ok: false, error: `按键失败：${err.message}` };
      }
    },
  },

  {
    name: 'phone_open_app',
    title: '打开手机应用',
    risk: 'medium',
    description: '通过包名或应用名打开手机上的应用（如 com.android.settings）。会改变手机状态，需人工审批。',
    params: {
      type: 'object',
      properties: {
        serial: { type: 'string', description: '设备序列号；不传则用第一台在线设备' },
        app: { type: 'string', description: '应用包名或应用名' },
      },
      required: ['app'],
    },
    async execute(args = {}, ctx = {}) {
      const mod = await loadAdb();
      if (!mod) return notReady();
      const target = await resolveSerial(mod, args.serial);
      if (target.error) return { ok: false, error: target.error };
      const app = String(args.app || '').trim();
      if (!app) return { ok: false, error: 'app 不能为空' };
      try {
        const result = await mod.openApp(target.serial, app);
        if (!result?.ok) return failure(result);
        auditPhone(ctx, 'phone.open_app', target.serial, `打开应用 ${app}`, 'medium');
        return { ok: true, serial: target.serial, detail: result.detail || `已打开 ${app}` };
      } catch (err) {
        return { ok: false, error: `打开应用失败：${err.message}` };
      }
    },
  },
];

export { loadAdb };
