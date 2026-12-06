/**
 * local.mjs — 本机系统信息采集（T7）。
 *
 * 数据来源：
 *   1. node:os — hostname/platform/release/arch/cpus/uptime/user（永远可用）；
 *   2. 一次 PowerShell CIM 查询 — CPU 型号与负载、内存、逻辑磁盘、Top 进程（Windows）；
 *   3. fs.statfsSync — PowerShell 不可用时的磁盘兜底；
 *   4. src/devices/adb.mjs — ADB 可用性与版本（复用 T5 探测，失败不影响本模块）。
 * 约定：**本模块任何情况下都不抛异常**，失败降级为 os 数据 + 空数组；结果缓存 5 秒。
 */
import { execFile } from 'node:child_process';
import { statfsSync, existsSync } from 'node:fs';
import { homedir, hostname, platform, release, arch, cpus, uptime, userInfo, totalmem, freemem } from 'node:os';
import { config } from '../config.mjs';

const CACHE_TTL_MS = 5000;
const PS_TIMEOUT_MS = 15000;
const MAX_BUFFER = 4 * 1024 * 1024;

let cache = { at: 0, data: null };
let inflight = null;
/** os.cpus() 上一次采样，用于计算增量负载（PowerShell 不可用时兜底） */
let lastCpuSample = null;

function round(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function clampPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** 从 os.cpus() 计算 CPU 使用率：优先用两次采样增量，首次用生命周期均值 */
function osCpuLoadPct() {
  const list = cpus();
  if (!list.length) return 0;
  const sum = { idle: 0, total: 0 };
  for (const cpu of list) {
    const t = cpu.times || {};
    const total = (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + (t.idle || 0);
    sum.idle += t.idle || 0;
    sum.total += total;
  }
  const prev = lastCpuSample;
  lastCpuSample = sum;
  if (prev && sum.total > prev.total && sum.idle >= prev.idle) {
    const dTotal = sum.total - prev.total;
    const dIdle = sum.idle - prev.idle;
    return clampPct(100 - (dIdle / dTotal) * 100);
  }
  return sum.total > 0 ? clampPct(100 - (sum.idle / sum.total) * 100) : 0;
}

/** 运行一次 PowerShell 并把 stdout 当 JSON 解析 */
function runPowerShellJson(command, timeoutMs = PS_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      execFile(
        process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
        { windowsHide: true, timeout: Math.max(2000, timeoutMs), maxBuffer: MAX_BUFFER, encoding: 'utf8' },
        (err, stdout) => {
          if (err) {
            done({ ok: false, error: err.killed ? 'PowerShell 查询超时' : err.message, data: null });
            return;
          }
          const lines = String(stdout || '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          // 取最后一行（避免 PowerShell 额外噪声），尝试逐行从后往前解析
          for (let i = lines.length - 1; i >= 0; i -= 1) {
            try {
              done({ ok: true, data: JSON.parse(lines[i]) });
              return;
            } catch {
              /* 继续尝试上一行 */
            }
          }
          done({ ok: false, error: 'PowerShell 返回内容不是合法 JSON', data: null });
        }
      );
    } catch (err) {
      done({ ok: false, error: err.message, data: null });
    }
  });
}

const PS_QUERY = `
$ErrorActionPreference='SilentlyContinue'
$cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,LoadPercentage
$os = Get-CimInstance -ClassName Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory
$disks = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace)
$proc = @(Get-CimInstance -ClassName Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } | Sort-Object PercentProcessorTime -Descending | Select-Object -First 8 Name,IDProcess,PercentProcessorTime,WorkingSetPrivate)
[pscustomobject]@{ cpu=$cpu; memTotalKB=$os.TotalVisibleMemorySize; memFreeKB=$os.FreePhysicalMemory; disks=$disks; processes=$proc } | ConvertTo-Json -Depth 5 -Compress
`;

/** 磁盘兜底：遍历盘符用 statfsSync 读取容量（仅 Windows） */
function statfsDisks() {
  if (process.platform !== 'win32') return [];
  const disks = [];
  for (let i = 67; i <= 90; i += 1) {
    const drive = `${String.fromCharCode(i)}:`;
    if (!existsSync(`${drive}\\`)) continue;
    try {
      const info = statfsSync(`${drive}\\`);
      const size = info.blocks * info.bsize;
      const free = info.bfree * info.bsize;
      if (size > 0) disks.push({ drive, sizeGB: round(size / 1024 ** 3, 1), freeGB: round(free / 1024 ** 3, 1) });
    } catch {
      /* 无权限的盘符忽略 */
    }
  }
  return disks;
}

function normalizeDisks(raw) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const disks = [];
  for (const item of list) {
    const drive = String(item?.DeviceID || item?.drive || '').trim();
    const size = Number(item?.Size ?? item?.sizeGB);
    const free = Number(item?.FreeSpace ?? item?.freeGB);
    if (!drive || !Number.isFinite(size) || size <= 0) continue;
    disks.push({
      drive,
      sizeGB: round(Number.isFinite(free) && size > 1e6 ? size / 1024 ** 3 : size, 1),
      freeGB: round(Number.isFinite(free) && free >= 0 ? (size > 1e6 ? free / 1024 ** 3 : free) : 0, 1),
    });
  }
  return disks;
}

function normalizeProcesses(raw) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out = [];
  for (const item of list) {
    const name = String(item?.Name || item?.name || '').trim();
    if (!name) continue;
    const cpuPct = clampPct(Number(item?.PercentProcessorTime ?? item?.cpuPct));
    const memBytes = Number(item?.WorkingSetPrivate ?? item?.WorkingSet64 ?? item?.memBytes);
    const memMB = Number.isFinite(memBytes) ? round(memBytes / 1024 / 1024, 1) : round(Number(item?.memMB) || 0, 1);
    out.push({ name, pid: Number(item?.IDProcess ?? item?.pid) || null, cpuPct, memMB });
  }
  return out;
}

async function readAdb() {
  try {
    const { detectAdb } = await import('../devices/adb.mjs');
    const detect = await detectAdb();
    return {
      available: Boolean(detect?.available),
      version: detect?.version || null,
      path: detect?.path || null,
      ...(detect?.available ? {} : { reason: detect?.reason || '未检测到 adb' }),
    };
  } catch {
    return { available: false, version: null, path: null, reason: 'ADB 模块不可用' };
  }
}

/** 组装一次本机信息快照（不含缓存逻辑，导出便于测试） */
export async function collectLocalInfo() {
  const osCpu = cpus();
  const cpuModel = osCpu[0]?.model || '未知 CPU';
  const logical = osCpu.length || 1;

  const [ps, adb] = await Promise.all([runPowerShellJson(PS_QUERY), readAdb()]);
  const data = ps.ok && ps.data ? ps.data : null;

  const cpuInfo = data?.cpu || null;
  const loadPct = Number.isFinite(Number(cpuInfo?.LoadPercentage))
    ? clampPct(Number(cpuInfo.LoadPercentage))
    : osCpuLoadPct();

  const memTotalBytes = Number(data?.memTotalKB) > 0 ? Number(data.memTotalKB) * 1024 : totalmem();
  const memFreeBytes = Number(data?.memFreeKB) >= 0 && data?.memFreeKB !== undefined
    ? Number(data.memFreeKB) * 1024
    : freemem();
  const memUsedPct = memTotalBytes > 0 ? clampPct(100 - (memFreeBytes / memTotalBytes) * 100) : 0;

  let disks = normalizeDisks(data?.disks);
  if (!disks.length) disks = statfsDisks();

  const account = (() => {
    try {
      return userInfo().username || '';
    } catch {
      return process.env.USERNAME || process.env.USER || '';
    }
  })();

  return {
    hostname: hostname(),
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: {
      model: String(cpuInfo?.Name || cpuModel).replace(/\s+/g, ' ').trim(),
      cores: Number(cpuInfo?.NumberOfCores) || Math.max(1, Math.round(logical / 2)),
      logical: Number(cpuInfo?.NumberOfLogicalProcessors) || logical,
      loadPct,
    },
    memory: {
      totalBytes: Math.round(memTotalBytes),
      freeBytes: Math.round(Math.max(0, memFreeBytes)),
      usedPct: memUsedPct,
    },
    disks,
    uptimeSec: Math.round(uptime()),
    node: process.version,
    user: account,
    topProcesses: normalizeProcesses(data?.processes),
    workspaceDir: config.workspaceDir,
    homeDir: homedir(),
    adb,
    source: data ? 'powershell-cim' : 'node-os',
    checkedAt: new Date().toISOString(),
  };
}

/**
 * 获取本机信息（5 秒缓存；并发请求合并）。
 * @param {{force?:boolean}} [options]
 */
export async function getLocalInfo({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.data && now - cache.at < CACHE_TTL_MS) return cache.data;
  if (!force && inflight) return inflight;
  inflight = (async () => {
    let data;
    try {
      data = await collectLocalInfo();
    } catch (err) {
      // 双重保险：collectLocalInfo 内部已 catch，这里再兜底一次，永不抛错
      data = {
        hostname: hostname(),
        platform: platform(),
        release: release(),
        arch: arch(),
        cpu: { model: cpus()[0]?.model || '未知 CPU', cores: 0, logical: cpus().length || 0, loadPct: 0 },
        memory: { totalBytes: totalmem(), freeBytes: freemem(), usedPct: 0 },
        disks: [],
        uptimeSec: Math.round(uptime()),
        node: process.version,
        user: '',
        topProcesses: [],
        workspaceDir: config.workspaceDir,
        homeDir: homedir(),
        adb: { available: false, version: null, reason: '采集失败' },
        source: 'node-os',
        checkedAt: new Date().toISOString(),
        error: `本机信息采集降级：${err?.message || err}`,
      };
    }
    cache = { at: Date.now(), data };
    inflight = null;
    return data;
  })();
  return inflight;
}

/** 清空缓存（测试用） */
export function clearLocalCache() {
  cache = { at: 0, data: null };
  inflight = null;
  lastCpuSample = null;
}
