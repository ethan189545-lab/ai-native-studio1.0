#!/usr/bin/env node
/**
 * Capability probe for the 11NLP relay gateway.
 * Checks per vendor key: /models, chat completions, streaming, tool calls,
 * embeddings, responses API, vision. Writes JSON results for the build.
 * Never prints full keys.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = {};
for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const BASE = (env.NLP_BASE_URL || 'https://www.11nlp.com/v1').replace(/\/$/, '');
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const PROVIDERS = [
  { name: 'DeepSeek', key: env.DEEPSEEK_API_KEY, models: ['deepseek-v4.1-flash', 'deepseek-v4-flash', 'deepseek-v4-pro'] },
  { name: 'Claude', key: env.CLAUDE_API_KEY, models: ['claude-haiku-4-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-opus-5'] },
  { name: 'ChatGPT', key: env.CHATGPT_API_KEY, models: ['gpt-5.6-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-astra'] },
  { name: 'Gemini', key: env.GEMINI_API_KEY, models: ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.1-pro-preview'] },
  { name: 'Grok', key: env.GROK_API_KEY, models: ['grok-4', 'grok-4.1', 'grok-3', 'grok-code-fast-1'] },
];

async function call(path, { method = 'GET', key, body, stream = false, timeout = 60000 } = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    const lat = Date.now() - t0;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { status: res.status, lat, error: txt.slice(0, 400) };
    }
    if (stream) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let chunks = 0;
      let sample = '';
      while (chunks < 4) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks++;
        sample += dec.decode(value, { stream: true });
      }
      reader.cancel().catch(() => {});
      return { status: res.status, lat, chunks, sample: sample.replace(/\n/g, ' | ').slice(0, 220) };
    }
    const json = await res.json().catch(() => null);
    return { status: res.status, lat, json };
  } catch (e) {
    return { status: 'ERR', lat: Date.now() - t0, error: String(e).slice(0, 300) };
  }
}

const CHAT = (model) => ({
  model,
  messages: [
    { role: 'system', content: 'You are a connectivity probe. Reply tersely.' },
    { role: 'user', content: 'Reply with exactly: pong' },
  ],
  max_tokens: 24,
  stream: false,
});
const TOOLS = (model) => ({
  model,
  messages: [{ role: 'user', content: 'What is the weather in Shanghai? Use the tool.' }],
  tools: [
    {
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Get current weather for a city',
        parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      },
    },
  ],
  tool_choice: 'auto',
  max_tokens: 64,
});

const out = { base: BASE, probedAt: new Date().toISOString(), providers: {} };

async function probeProvider(p) {
  const r = { hasKey: Boolean(p.key), models: null, chat: null, stream: null, tools: null, embed: null, responses: null, vision: null };
  if (!p.key) { out.providers[p.name] = r; console.log(`[${p.name}] NO KEY`); return; }

  const mres = await call('/models', { key: p.key });
  let ids = [];
  if (mres.json?.data) ids = mres.json.data.map((d) => d.id).filter(Boolean);
  r.models = { status: mres.status, lat: mres.lat, count: ids.length, ids: ids.slice(0, 80), error: mres.error };
  console.log(`[${p.name}] models: HTTP ${mres.status} ${mres.lat}ms n=${ids.length} ${ids.slice(0, 12).join(', ')}`);

  let model = p.models.find((m) => ids.includes(m)) || p.models[0];
  if (!ids.length && !model) { out.providers[p.name] = r; return; }
  r.testModel = model;

  const cres = await call('/chat/completions', { method: 'POST', key: p.key, body: CHAT(model) });
  const msg = cres.json?.choices?.[0]?.message;
  r.chat = {
    status: cres.status,
    lat: cres.lat,
    content: msg?.content?.slice?.(0, 120) ?? null,
    finish: cres.json?.choices?.[0]?.finish_reason ?? null,
    usage: cres.json?.usage ?? null,
    error: cres.error,
  };
  console.log(`[${p.name}] chat(${model}): HTTP ${cres.status} ${cres.lat}ms content=${JSON.stringify(r.chat.content)} finish=${r.chat.finish} err=${cres.error ? cres.error.slice(0, 120) : ''}`);

  if (cres.status === 200) {
    const sres = await call('/chat/completions', {
      method: 'POST',
      key: p.key,
      body: { ...CHAT(model), stream: true },
      stream: true,
    });
    r.stream = { status: sres.status, lat: sres.lat, chunks: sres.chunks, sample: sres.sample, error: sres.error };
    console.log(`[${p.name}] stream: HTTP ${sres.status} ${sres.lat}ms chunks=${sres.chunks ?? '-'} sample=${(sres.sample || sres.error || '').slice(0, 100)}`);

    const tres = await call('/chat/completions', { method: 'POST', key: p.key, body: TOOLS(model) });
    const tc = tres.json?.choices?.[0]?.message?.tool_calls;
    r.tools = {
      status: tres.status,
      lat: tres.lat,
      toolCalls: tc ? tc.map((t) => ({ name: t.function?.name, args: t.function?.arguments?.slice?.(0, 160) })) : null,
      finish: tres.json?.choices?.[0]?.finish_reason ?? null,
      error: tres.error,
    };
    console.log(`[${p.name}] tools: HTTP ${tres.status} ${tres.lat}ms toolCalls=${tc ? JSON.stringify(r.tools.toolCalls) : 'none'} finish=${r.tools.finish} err=${tres.error ? tres.error.slice(0, 100) : ''}`);
  }

  const eres = await call('/embeddings', {
    method: 'POST',
    key: p.key,
    body: { model: 'text-embedding-3-small', input: 'hello world' },
  });
  let embedOk = eres.status === 200 && Array.isArray(eres.json?.data?.[0]?.embedding);
  if (!embedOk) {
    const eres2 = await call('/embeddings', { method: 'POST', key: p.key, body: { model: 'embedding-3', input: 'hello world' } });
    if (eres2.status === 200 && Array.isArray(eres2.json?.data?.[0]?.embedding)) { embedOk = true; eres.status = 200; eres.lat = eres2.lat; eres.json = eres2.json; }
    r.embedTried = ['text-embedding-3-small', 'embedding-3'];
  }
  r.embed = { status: eres.status, lat: eres.lat, dim: embedOk ? eres.json.data[0].embedding.length : null, error: eres.error };
  console.log(`[${p.name}] embed: HTTP ${eres.status} ${eres.lat}ms dim=${r.embed.dim ?? '-'}`);

  if (p.name === 'ChatGPT') {
    const rres = await call('/responses', {
      method: 'POST',
      key: p.key,
      body: { model, input: 'Reply with exactly: pong', max_output_tokens: 32 },
    });
    r.responses = { status: rres.status, lat: rres.lat, keys: rres.json ? Object.keys(rres.json).slice(0, 10) : null, error: rres.error };
    console.log(`[${p.name}] responses: HTTP ${rres.status} ${rres.lat}ms keys=${r.responses.keys ? r.responses.keys.join(',') : '-'} err=${rres.error ? rres.error.slice(0, 100) : ''}`);
  }

  if (p.name === 'Gemini' || p.name === 'Claude') {
    const vres = await call('/chat/completions', {
      method: 'POST',
      key: p.key,
      body: {
        model,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'What is the color of this 1x1 pixel? Reply one word.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_1X1}` } },
          ],
        }],
        max_tokens: 32,
      },
    });
    const vmsg = vres.json?.choices?.[0]?.message;
    r.vision = { status: vres.status, lat: vres.lat, content: vmsg?.content?.slice?.(0, 80) ?? null, error: vres.error };
    console.log(`[${p.name}] vision: HTTP ${vres.status} ${vres.lat}ms content=${JSON.stringify(r.vision.content)} err=${vres.error ? vres.error.slice(0, 100) : ''}`);
  }

  out.providers[p.name] = r;
}

const t0 = Date.now();
await Promise.allSettled(PROVIDERS.map(probeProvider));
out.elapsedMs = Date.now() - t0;

// local free-model relay (optional fallback)
try {
  const kf = join(process.env.USERPROFILE || '', '.dsh', 'openai-gateway', 'api-key');
  const localKey = readFileSync(kf, 'utf8').trim();
  const local = await call('http://127.0.0.1:8317/v1/models', { key: localKey }).catch((e) => ({ status: 'ERR', error: String(e) }));
  // call() prepends BASE; redo directly
  const t1 = Date.now();
  const res = await fetch('http://127.0.0.1:8317/v1/models', { headers: { Authorization: `Bearer ${localKey}` }, signal: AbortSignal.timeout(8000) });
  const json = await res.json().catch(() => null);
  out.localRelay = { status: res.status, lat: Date.now() - t1, models: json?.data?.map((d) => d.id)?.slice(0, 20) ?? null };
  console.log(`[LocalRelay:8317] HTTP ${res.status} models=${out.localRelay.models?.join(',') ?? '-'}`);
} catch (e) {
  out.localRelay = { error: String(e) };
  console.log(`[LocalRelay:8317] ERR ${String(e)}`);
}

writeFileSync(join(root, 'scripts', 'probe-results.json'), JSON.stringify(out, null, 2));
console.log(`\nSaved -> scripts/probe-results.json (total ${out.elapsedMs}ms)`);
