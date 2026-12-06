/**
 * http.mjs — 极简路由/JSON/SSE 框架（零依赖）。
 *
 * 路由模块用法（src/routes/*.mjs）：
 *   export default function register(api) {
 *     api.get('/api/items/:id', async (ctx) => ({ ok: true, id: ctx.params.id }));
 *     api.post('/api/items', async (ctx) => { ... return { ok: true }; });
 *     api.get('/api/events/:id', (ctx) => {
 *       const sse = ctx.sse();
 *       sse.send('hello', { hi: 1 });
 *     });
 *   }
 *
 * ctx: { req, res, method, path, params, query, body, sse(), header(name), setCookie }
 * 处理器返回值：对象 -> JSON 200；{ __status, ... } 自定义状态；undefined -> 已自行响应。
 */
const JSON_LIMIT = 64 * 1024 * 1024; // 64MB，支持图片 base64 上传

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > JSON_LIMIT) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function openSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  let closed = false;
  const heartbeat = setInterval(() => {
    if (!closed) res.write(`: ping ${Date.now()}\n\n`);
  }, 15000);
  heartbeat.unref?.();
  res.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
  });
  return {
    send(event, data) {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`);
    },
    comment(text = '') {
      if (!closed) res.write(`: ${text}\n\n`);
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      res.end();
    },
    get closed() {
      return closed;
    },
  };
}

export function createApi() {
  /** @type {{method:string, segments:string[], handler:Function}[]} */
  const routes = [];

  function add(method, path, handler) {
    routes.push({ method, segments: path.split('/').filter(Boolean), handler });
  }

  const api = {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    put: (p, h) => add('PUT', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    routes,

    async handle(req, res) {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const segments = url.pathname.split('/').filter(Boolean);
      let match = null;
      let params = {};
      for (const route of routes) {
        if (route.method !== req.method) continue;
        if (route.segments.length !== segments.length) continue;
        const p = {};
        let ok = true;
        for (let i = 0; i < segments.length; i++) {
          const rs = route.segments[i];
          if (rs.startsWith(':')) p[rs.slice(1)] = decodeURIComponent(segments[i]);
          else if (rs !== segments[i]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          match = route;
          params = p;
          break;
        }
      }

      if (!match) return json(res, 404, { error: 'Not Found', path: url.pathname });

      const ctx = {
        req,
        res,
        method: req.method,
        path: url.pathname,
        params,
        query: url.searchParams,
        body: {},
        sse: null,
        sseOpened: false,
      };

      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const raw = await readBody(req);
          if (raw.length) {
            const ct = String(req.headers['content-type'] || '');
            if (ct.includes('application/json')) {
              try {
                ctx.body = JSON.parse(raw.toString('utf8'));
              } catch {
                return json(res, 400, { error: 'JSON 解析失败' });
              }
            } else {
              ctx.rawBody = raw;
            }
          }
        }

        ctx.sse = () => {
          if (ctx.sseOpened) return ctx.sseWriter;
          ctx.sseOpened = true;
          ctx.sseWriter = openSse(res);
          return ctx.sseWriter;
        };

        const result = await match.handler(ctx);
        if (ctx.sseOpened) return; // SSE 路由自行管理响应
        if (result === undefined) return;
        if (result && typeof result === 'object' && result.__status) {
          const { __status, ...rest } = result;
          return json(res, __status, rest);
        }
        return json(res, 200, result);
      } catch (err) {
        const status = err.status || 500;
        if (status >= 500) console.error(`[api] ${req.method} ${url.pathname} -> ${err.stack || err.message}`);
        if (res.headersSent) {
          try {
            res.end();
          } catch {
            /* noop */
          }
          return;
        }
        return json(res, status, { error: err.message || 'Internal Error', code: err.code });
      }
    },
  };

  return api;
}

export function jsonResponse(res, status, data) {
  json(res, status, data);
}
