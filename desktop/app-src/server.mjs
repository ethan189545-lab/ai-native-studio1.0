#!/usr/bin/env node
/**
 * server.mjs — AI Native Studio 服务入口。
 * 静态站点 + JSON API + SSE + 手机访问（绑定 0.0.0.0，局域网地址启动时打印）。
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { networkInterfaces, platform, release } from 'node:os';
import { config, listProviders } from './src/config.mjs';
import { createApi } from './src/http.mjs';
import { db } from './src/db.mjs';

const api = createApi();

/** 局域网地址：过滤虚拟机/回环网卡，优先 Wi-Fi / 以太网，供手机访问 */
function lanInterfaces() {
  const result = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const net of list || []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      if (/vmware|virtualbox|hyper-v|vethernet|wsl|docker|loopback|tap|tun/i.test(name)) continue;
      const score = /wi-?fi|wlan|无线|ethernet|以太网/i.test(name) ? 0 : 1;
      result.push({ name, address: net.address, url: `http://${net.address}:${config.port}`, score });
    }
  }
  return result.sort((a, b) => a.score - b.score);
}

// ---------- 基础系统接口（Lead 维护） ----------
api.get('/api/health', async () => ({
  ok: true,
  app: config.appName,
  version: config.version,
  startedAt: config.startedAt,
  uptimeSec: Math.round(process.uptime()),
  routingProfile: config.defaultProfile,
  providers: listProviders(),
}));

api.get('/api/system', async () => {
  const lans = lanInterfaces();
  const lanUrls = lans.map((l) => l.url);
  return {
    app: config.appName,
    version: config.version,
    node: process.version,
    platform: `${platform()} ${release()}`,
    host: config.host,
    port: config.port,
    localUrl: `http://127.0.0.1:${config.port}`,
    lanUrls,
    lanInterfaces: lans.map(({ name, address, url }) => ({ name, address, url })),
    primaryLanUrl: lanUrls[0] || null,
    relayBaseURL: config.relayBaseURL,
    dataDir: config.dataDir,
    workspaceDir: config.workspaceDir,
    startedAt: config.startedAt,
    uptimeSec: Math.round(process.uptime()),
    routingProfile: config.defaultProfile,
    profiles: (await import('./src/config.mjs')).listProfiles(),
    maxRunMs: config.maxRunMs,
  };
});

// ---------- 业务路由（由各模块注册；缺失时提示但不阻断启动） ----------
const ROUTE_MODULES = [
  'chat',
  'runs',
  'approvals',
  'knowledge',
  'memory',
  'models',
  'traces',
  'evals',
  'prompts',
  'feedback',
  'settings',
  'tools',
  'capabilities',
  'uploads',
  'devices',
  'search',
  'notify',
  'machine',
  'cockpit',
  'integrations',
];

// 通知集成：订阅全局运行事件（飞书 / 企业微信 / 通用 webhook），未配置或模块缺失时静默降级
try {
  const notify = await import('./src/notify/notify.mjs');
  if (typeof notify.initNotifications === 'function') {
    notify.initNotifications();
    console.log('[server] 通知集成已初始化');
  }
} catch (err) {
  console.log('[server] 通知集成未启用（可选模块）:', err.code === 'ERR_MODULE_NOT_FOUND' ? '模块待安装' : err.message);
}

const loadReport = [];
for (const name of ROUTE_MODULES) {
  try {
    const mod = await import(`./src/routes/${name}.mjs`);
    if (typeof mod.default === 'function') {
      mod.default(api);
      loadReport.push(`${name} ✓`);
    } else {
      loadReport.push(`${name} ✗ (无默认导出)`);
    }
  } catch (err) {
    if (err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes(`${name}.mjs`)) {
      loadReport.push(`${name} · 待实现`);
    } else {
      loadReport.push(`${name} ✗ ${err.message}`);
      console.error(`[server] 路由 ${name}.mjs 加载失败:`, err);
    }
  }
}

// ---------- 静态资源 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json',
};

async function sendFile(res, filePath, { cache = 'no-cache' } = {}) {
  try {
    const st = await stat(filePath);
    if (!st.isFile()) throw new Error('not a file');
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': cache,
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}

function safeJoin(baseDir, userPath) {
  const cleaned = normalize(userPath).replace(/^([/\\])+/, '');
  const full = resolve(baseDir, cleaned);
  const base = resolve(baseDir);
  if (full !== base && !full.startsWith(base + requireSep())) return null;
  return full;
}
function requireSep() {
  return process.platform === 'win32' ? '\\' : '/';
}

const server = createServer(async (req, res) => {
  const startedAt = Date.now();
  try {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith('/api/')) {
      await api.handle(req, res);
      return;
    }

    if (pathname.startsWith('/uploads/')) {
      const file = safeJoin(config.uploadsDir, pathname.slice('/uploads/'.length));
      if (!file) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      return sendFile(res, file, { cache: 'public, max-age=3600' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method Not Allowed');
    }

    let rel = pathname === '/' ? '/index.html' : pathname;
    let file = safeJoin(config.publicDir, rel);
    if (!file) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (!existsSync(file) || !(await stat(file)).isFile()) {
      // SPA fallback（hash 路由通常用不到，直接访问未知名时回首页）
      if (!extname(pathname)) return sendFile(res, join(config.publicDir, 'index.html'));
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    return sendFile(res, file);
  } catch (err) {
    console.error('[server] 请求处理失败:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    }
  } finally {
    if (process.env.ANS_HTTP_LOG === '1') {
      console.log(`[http] ${req.method} ${req.url} ${Date.now() - startedAt}ms`);
    }
  }
});

const lanUrls = () => lanInterfaces().map((l) => l.url);

const banner = () => {
  const providers = listProviders();
  const keysLine = providers.map((p) => `${p.name}:${p.hasKey ? '✓' : '✗'}`).join('  ');
  console.log('');
  console.log('  ╭──────────────────────────────────────────────────────╮');
  console.log('  │  AI Native Studio · 原生智能工作台                    │');
  console.log('  ╰──────────────────────────────────────────────────────╯');
  console.log(`  本地:   http://127.0.0.1:${config.port}`);
  for (const u of lanUrls()) console.log(`  局域网: ${u}   ← 手机访问`);
  console.log(`  模型:   ${keysLine}`);
  console.log(`  路由模块: ${loadReport.join(' | ')}`);
  console.log('');
};

server.listen(config.port, config.host, () => {
  banner();
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] 收到 ${signal}，正在保存数据并退出…`);
  try {
    db.flush();
  } catch (err) {
    console.error('[server] flush 失败:', err);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
  console.error('[server] 未捕获异常:', err);
  try {
    db.flush();
  } catch {
    /* ignore */
  }
});
process.on('unhandledRejection', (err) => {
  console.error('[server] 未处理的 Promise 拒绝:', err);
});
