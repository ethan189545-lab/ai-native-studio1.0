/**
 * AI Native Studio · Electron 桌面 App 主进程
 * - 启动内置 Node 后端（ELECTRON_RUN_AS_NODE），随机空闲端口
 * - 打开原生窗口加载本地 UI（不经过浏览器）
 * - 数据与 .env 存放在系统用户数据目录，不写入安装目录
 */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');

const APP_TITLE = 'AI Native Studio';
let serverProc = null;
let win = null;
let serverPort = null;
let quitting = false;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForServer(port, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() > deadline) return reject(new Error('后端启动超时'));
      setTimeout(attempt, 400);
    };
    attempt();
  });
}

/* ---------- v1.3 本地模型：启动时自动拉起 Ollama（local / auto 模式） ---------- */
function readEnvValue(file, key) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] === key) return m[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    /* ignore */
  }
  return '';
}

function probeOllama(base, timeoutMs = 1200) {
  return new Promise((resolve) => {
    try {
      const u = new URL(`${base}/api/tags`);
      const req = http.get({ host: u.hostname, port: u.port || 80, path: u.pathname, timeout: timeoutMs }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureOllama() {
  const envFile = path.join(app.getPath('userData'), '.env');
  const mode = String(process.env.MODEL_PROFILE || readEnvValue(envFile, 'MODEL_PROFILE') || 'auto').toLowerCase();
  if (mode === 'cloud') return;
  const base = String(
    process.env.OLLAMA_BASE_URL || readEnvValue(envFile, 'OLLAMA_BASE_URL') || 'http://127.0.0.1:11434/v1',
  ).replace(/\/v1\/?$/, '');
  if (await probeOllama(base)) return;
  const candidates = [
    process.env.OLLAMA_EXE,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : '',
    '/usr/local/bin/ollama',
    '/opt/homebrew/bin/ollama',
    '/usr/bin/ollama',
  ].filter(Boolean);
  const bin = candidates.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
  if (!bin) return;
  try {
    const child = spawn(bin, ['serve'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, OLLAMA_HOST: base.replace(/^https?:\/\//, '') },
    });
    child.unref();
  } catch {
    return;
  }
  for (let i = 0; i < 30; i += 1) {
    await sleep(500);
    if (await probeOllama(base)) return;
  }
}

function ensureUserEnv() {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const envFile = path.join(userData, '.env');
  if (!fs.existsSync(envFile)) {
    try {
      fs.copyFileSync(path.join(__dirname, '.env.example'), envFile);
    } catch {
      /* ignore */
    }
  }
  return envFile;
}

async function startServer() {
  const userData = app.getPath('userData');
  const envFile = ensureUserEnv();
  const dataDir = path.join(userData, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  serverPort = await getFreePort();
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PORT: String(serverPort),
    ANS_DATA_DIR: dataDir,
    ANS_ENV_FILE: envFile,
    ANS_APP_MODE: '1',
  };
  serverProc = spawn(process.execPath, [path.join(__dirname, 'server.mjs')], {
    cwd: __dirname,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[server:err] ${d}`));
  serverProc.on('exit', (code) => {
    if (!quitting) {
      dialog.showErrorBox('后端服务已停止', `AI Native Studio 后端进程退出（code ${code}）。请重新启动应用。`);
      app.quit();
    }
  });
  await waitForServer(serverPort);
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    title: APP_TITLE,
    backgroundColor: '#080a0f',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    win = null;
  });
  // 外部链接交给系统浏览器，窗口内不放行新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  await win.loadURL(`http://127.0.0.1:${serverPort}/`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      await ensureOllama();
      await startServer();
      await createWindow();
    } catch (err) {
      dialog.showErrorBox('AI Native Studio 启动失败', String((err && err.stack) || err));
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    quitting = true;
    if (serverProc) {
      try {
        serverProc.kill();
      } catch {
        /* ignore */
      }
    }
  });
  app.on('window-all-closed', () => app.quit());
}
