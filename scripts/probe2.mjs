#!/usr/bin/env node
/** Second probe: Claude/Gemini/Grok with real model ids, vision, image generation. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = {};
for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const BASE = env.NLP_BASE_URL.replace(/\/$/, '');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function call(path, { key, body, headers = {}, stream = false, timeout = 90000 } = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    const lat = Date.now() - t0;
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { status: res.status, lat, error: txt.slice(0, 300) };
    }
    if (stream) {
      const reader = res.body.getReader();
      let chunks = 0;
      let sample = '';
      while (chunks < 3) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks++;
        sample += new TextDecoder().decode(value, { stream: true });
      }
      reader.cancel().catch(() => {});
      return { status: res.status, lat, chunks, sample: sample.replace(/\n/g, ' | ').slice(0, 200) };
    }
    return { status: res.status, lat, json: await res.json().catch(() => null) };
  } catch (e) {
    return { status: 'ERR', lat: Date.now() - t0, error: String(e).slice(0, 300) };
  }
}

const summary = {};
function report(name, r, extra = '') {
  summary[name] = r;
  const detail = r.error ? `err=${r.error.slice(0, 160)}` : extra;
  console.log(`[${name}] HTTP ${r.status} ${r.lat}ms ${detail}`);
}

const keyOf = { deepseek: env.DEEPSEEK_API_KEY, chatgpt: env.CHATGPT_API_KEY, claude: env.CLAUDE_API_KEY, gemini: env.GEMINI_API_KEY, grok: env.GROK_API_KEY };
const msgs = (text) => [{ role: 'user', content: text }];

// ---- Claude variants ----
{
  const variants = [
    ['sys', { model: 'claude-sonnet-5', messages: [{ role: 'system', content: 'Reply tersely.' }, ...msgs("say 'pong'")], max_tokens: 24 }],
    ['nosys', { model: 'claude-sonnet-5', messages: msgs("say 'pong'"), max_tokens: 24 }],
    ['ua', { model: 'claude-sonnet-5', messages: msgs("say 'pong'"), max_tokens: 24 }, { 'User-Agent': 'claude-cli/2.1.335 (external, cli)', 'x-app': 'cli', 'anthropic-version': '2023-06-01' }],
    ['stream', { model: 'claude-sonnet-5', messages: msgs("say 'pong'"), max_tokens: 24, stream: true }],
  ];
  for (const [tag, body, headers] of variants) {
    const r = await call('/chat/completions', { key: keyOf.claude, body, headers, stream: tag === 'stream' });
    const content = r.json?.choices?.[0]?.message?.content;
    report(`claude:${tag}`, r, `content=${JSON.stringify(content)?.slice(0, 80)}`);
  }
}

// ---- Gemini retries ----
for (const model of ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-4-carbon']) {
  const r = await call('/chat/completions', {
    key: keyOf.gemini,
    body: { model, messages: msgs("say 'pong'"), max_tokens: 24 },
  });
  report(`gemini:${model}`, r, `content=${JSON.stringify(r.json?.choices?.[0]?.message?.content)?.slice(0, 80)}`);
}

// ---- Grok ----
for (const model of ['grok-4.5', 'grok-4.6']) {
  const r = await call('/chat/completions', {
    key: keyOf.grok,
    body: { model, messages: msgs("say 'pong'"), max_tokens: 24 },
  });
  report(`grok:${model}`, r, `content=${JSON.stringify(r.json?.choices?.[0]?.message?.content)?.slice(0, 80)}`);
}
{
  const r = await call('/chat/completions', {
    key: keyOf.grok,
    body: {
      model: 'grok-4.5',
      messages: [{ role: 'user', content: 'What is the weather in Shanghai? Use the tool.' }],
      tools: [{ type: 'function', function: { name: 'get_weather', description: 'weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }],
      max_tokens: 64,
    },
  });
  const tc = r.json?.choices?.[0]?.message?.tool_calls;
  report('grok:tools', r, `toolCalls=${tc ? JSON.stringify(tc.map((t) => t.function?.name)) : 'none'}`);
}

// ---- Vision ----
for (const [vendor, model] of [['claude', 'claude-sonnet-5'], ['gemini', 'gemini-4-neon'], ['chatgpt', 'gpt-6.2-sol'], ['grok', 'grok-4.5']]) {
  const r = await call('/chat/completions', {
    key: keyOf[vendor],
    body: {
      model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What color is this pixel? One word.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
          ],
        },
      ],
      max_tokens: 32,
    },
  });
  report(`vision:${vendor}`, r, `content=${JSON.stringify(r.json?.choices?.[0]?.message?.content)?.slice(0, 100)}`);
}

// ---- Image generation ----
for (const model of ['grok-imagine-image-2.0', 'grok-imagine-image-quality']) {
  const r = await call('/images/generations', {
    key: keyOf.grok,
    body: { model, prompt: 'A minimal dark UI mockup of an AI console, neon violet accents', n: 1, size: '1024x1024' },
    timeout: 120000,
  });
  const d = r.json?.data?.[0];
  report(`imagegen:${model}`, r, d ? `keys=${Object.keys(d).join(',')} b64len=${d.b64_json?.length ?? '-'} url=${(d.url || '').slice(0, 60)}` : 'no data');
  if (d?.b64_json) {
    writeFileSync(join(root, 'scripts', `probe-image-${model}.png`), Buffer.from(d.b64_json, 'base64'));
    console.log(`  saved probe-image-${model}.png (${Buffer.byteLength(d.b64_json, 'base64')} bytes)`);
  }
}

writeFileSync(join(root, 'scripts', 'probe2-results.json'), JSON.stringify(summary, null, 2));
console.log('\nSaved -> scripts/probe2-results.json');
