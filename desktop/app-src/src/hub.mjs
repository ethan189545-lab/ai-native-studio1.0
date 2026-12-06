/**
 * hub.mjs — per-run event channel for SSE replay.
 *
 * 每个 Agent 运行（run）一条通道：事件带递增 seq，SSE 客户端连上后先回放全部历史再订阅实时。
 * 因此刷新页面 / 断线重连不会丢事件（客户端按 seq 去重）。
 */
const channels = new Map();
const MAX_EVENTS = 8000;
const TTL_MS = 1000 * 60 * 60 * 6; // 6 小时
const globalListeners = new Set();

/** 全局运行事件监听（通知集成等场景使用）。返回取消函数。 */
export function onRunEvent(fn) {
  globalListeners.add(fn);
  return () => globalListeners.delete(fn);
}

function cleanup() {
  const now = Date.now();
  for (const [id, ch] of channels) {
    if (now - ch.updatedAt > TTL_MS && ch.subscribers.size === 0) channels.delete(id);
  }
}
setInterval(cleanup, 1000 * 60 * 10).unref?.();

export function createRunChannel(id) {
  const state = {
    id,
    seq: 0,
    events: [],
    subscribers: new Set(),
    updatedAt: Date.now(),
    closed: false,
  };

  const channel = {
    id,
    get closed() {
      return state.closed;
    },
    emit(type, data = {}) {
      if (state.closed) return;
      const event = { seq: ++state.seq, type, ts: Date.now(), data };
      state.events.push(event);
      state.updatedAt = Date.now();
      if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
      for (const fn of state.subscribers) {
        try {
          fn(event);
        } catch (err) {
          console.warn(`[hub] subscriber error on ${id}: ${err.message}`);
        }
      }
      for (const fn of globalListeners) {
        try {
          fn({ runId: id, ...event });
        } catch (err) {
          console.warn(`[hub] global listener error on ${id}: ${err.message}`);
        }
      }
      return event;
    },
    events() {
      return state.events.slice();
    },
    subscribe(fn) {
      for (const ev of state.events) {
        try {
          fn(ev);
        } catch {
          /* ignore replay errors */
        }
      }
      state.subscribers.add(fn);
      return () => state.subscribers.delete(fn);
    },
    close() {
      state.closed = true;
    },
  };

  channels.set(id, { ...state, channel, get subscribers() { return state.subscribers; }, get updatedAt() { return state.updatedAt; } });
  // 上面解构会丢失引用，重新以真实对象管理：
  channels.set(id, Object.assign(state, { channel }));
  return channel;
}

export function getRunChannel(id) {
  return channels.get(id)?.channel || null;
}

export function hasRunChannel(id) {
  return channels.has(id);
}

export function channelCount() {
  return channels.size;
}
