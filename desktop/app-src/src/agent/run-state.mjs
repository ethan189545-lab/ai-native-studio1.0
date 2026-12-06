/**
 * run-state.mjs — Run 运行期控制（AbortController、取消标记、超时计时）。
 *
 * 职责：让 HTTP 层的 POST /api/runs/:id/cancel 能在任意阶段中断 LLM 调用与工具执行，
 * 并区分「用户取消」与「运行超时」两种中止原因。
 */

export class RunCancelledError extends Error {
  constructor(message = '运行已取消') {
    super(message);
    this.name = 'RunCancelledError';
    this.code = 'CANCELLED';
  }
}

const controls = new Map();

/**
 * 注册一个 run 的运行控制对象。
 * @param {string} runId
 * @param {{channel?:object|null, maxRunMs?:number}} options
 */
export function createRunControl(runId, { channel = null, maxRunMs = 0 } = {}) {
  const controller = new AbortController();
  const control = {
    runId,
    channel,
    controller,
    cancelled: false,
    timedOut: false,
    finished: false,
    startedAt: Date.now(),
    maxRunMs,
    timer: null,
  };
  if (Number(maxRunMs) > 0) {
    control.timer = setTimeout(() => {
      if (control.finished) return;
      control.timedOut = true;
      try {
        controller.abort(Object.assign(new Error('运行超时'), { code: 'TIMEOUT' }));
      } catch {
        /* ignore */
      }
    }, Number(maxRunMs));
    control.timer.unref?.();
  }
  controls.set(runId, control);
  return control;
}

export function getRunControl(runId) {
  return controls.get(runId) || null;
}

/** 请求取消：置标记 + abort。返回是否确实中断了一个进行中的 run。 */
export function requestCancel(runId) {
  const control = controls.get(runId);
  if (!control || control.finished) return false;
  control.cancelled = true;
  try {
    control.controller.abort(new RunCancelledError('运行已取消'));
  } catch {
    /* ignore */
  }
  return true;
}

/** run 结束后清理控制对象（SSE 通道仍保留，供回放） */
export function finishRun(runId) {
  const control = controls.get(runId);
  if (!control) return;
  control.finished = true;
  if (control.timer) clearTimeout(control.timer);
  controls.delete(runId);
}

export function isCancelled(control) {
  return Boolean(control?.cancelled);
}

export function isTimedOut(control) {
  return Boolean(control?.timedOut);
}

/** 在步骤/工具边界检查中止，抛错交由主流程统一收尾 */
export function throwIfAborted(control) {
  if (control?.cancelled) throw new RunCancelledError('运行已取消');
  if (control?.timedOut) throw Object.assign(new Error('运行超时'), { code: 'TIMEOUT' });
  if (control?.controller?.signal?.aborted) {
    const reason = control.controller.signal.reason;
    if (reason instanceof Error) throw reason;
    throw new RunCancelledError('运行已取消');
  }
}

export function activeRunIds() {
  return [...controls.keys()];
}

export function activeRunCount() {
  return controls.size;
}
