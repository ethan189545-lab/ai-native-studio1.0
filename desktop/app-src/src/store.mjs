/**
 * store.mjs — zero-dependency JSON document store.
 *
 * 用途：会话、运行、轨迹、知识库、记忆、评测、提示词版本、审计日志等所有持久化。
 * 每个 collection 对应 data/collections/<name>.json，写入为防抖 + 原子 rename。
 *
 * 用法：
 *   import { openStore, newId } from './store.mjs';
 *   const db = openStore(config.dataDir);
 *   const sessions = db.collection('sessions');
 *   sessions.insert({ id: newId('ses'), title: '...' });
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function newId(prefix = 'id') {
  const ts = Date.now().toString(36);
  const rnd = randomUUID().replace(/-/g, '').slice(0, 8);
  return `${prefix}_${ts}${rnd}`;
}

function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

export function openStore(dataDir) {
  const dir = join(dataDir, 'collections');
  mkdirSync(dir, { recursive: true });

  /** @type {Map<string, {docs: any[], loaded: boolean, dirty: boolean}>} */
  const cache = new Map();
  /** @type {Map<string, NodeJS.Timeout>} */
  const timers = new Map();

  function pathOf(name) {
    return join(dir, `${name}.json`);
  }

  function load(name) {
    let entry = cache.get(name);
    if (entry?.loaded) return entry;
    entry = entry || { docs: [], loaded: false, dirty: false };
    const file = pathOf(name);
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        entry.docs = Array.isArray(raw) ? raw : Array.isArray(raw.docs) ? raw.docs : [];
      } catch (err) {
        console.warn(`[store] 读取 ${name}.json 失败，使用空集合：${err.message}`);
        entry.docs = [];
      }
    }
    entry.loaded = true;
    cache.set(name, entry);
    return entry;
  }

  function persist(name) {
    const entry = load(name);
    const file = pathOf(name);
    const tmp = file + '.tmp';
    const payload = { version: 1, name, updatedAt: new Date().toISOString(), docs: entry.docs };
    try {
      writeFileSync(tmp, JSON.stringify(payload, null, 0), 'utf8');
      renameSync(tmp, file);
      entry.dirty = false;
    } catch (err) {
      console.error(`[store] 写入 ${name} 失败: ${err.message}`);
    }
  }

  function schedule(name) {
    const entry = load(name);
    if (entry.dirty) return;
    entry.dirty = true;
    const t = setTimeout(() => {
      timers.delete(name);
      persist(name);
    }, 40);
    t.unref?.();
    timers.set(name, t);
  }

  function collection(name) {
    const entry = load(name);
    return {
      name,
      all() {
        return deepClone(entry.docs);
      },
      find(predicate) {
        return deepClone(entry.docs.filter(predicate));
      },
      get(id) {
        return deepClone(entry.docs.find((d) => d.id === id));
      },
      count(predicate) {
        return predicate ? entry.docs.filter(predicate).length : entry.docs.length;
      },
      insert(doc) {
        const rec = { id: doc.id || newId(name.slice(0, 3)), createdAt: new Date().toISOString(), ...doc };
        entry.docs.push(rec);
        schedule(name);
        return deepClone(rec);
      },
      insertMany(docs) {
        return docs.map((d) => this.insert(d));
      },
      update(id, patch) {
        const idx = entry.docs.findIndex((d) => d.id === id);
        if (idx < 0) return null;
        const next = { ...entry.docs[idx], ...patch, id, updatedAt: new Date().toISOString() };
        entry.docs[idx] = next;
        schedule(name);
        return deepClone(next);
      },
      remove(id) {
        const idx = entry.docs.findIndex((d) => d.id === id);
        if (idx < 0) return false;
        entry.docs.splice(idx, 1);
        schedule(name);
        return true;
      },
      removeWhere(predicate) {
        const before = entry.docs.length;
        for (let i = entry.docs.length - 1; i >= 0; i--) {
          if (predicate(entry.docs[i])) entry.docs.splice(i, 1);
        }
        if (entry.docs.length !== before) schedule(name);
        return before - entry.docs.length;
      },
      replaceAll(docs) {
        entry.docs = docs.map((d) => (d.id ? d : { id: newId(name.slice(0, 3)), ...d }));
        schedule(name);
        return entry.docs.length;
      },
      clear() {
        entry.docs = [];
        schedule(name);
      },
    };
  }

  return {
    collection,
    /** 立即刷盘（进程退出 / 测试用） */
    flush() {
      for (const [name, timer] of timers) {
        clearTimeout(timer);
        timers.delete(name);
        persist(name);
      }
      for (const [name, entry] of cache) {
        if (entry.dirty) persist(name);
      }
    },
    exportAll() {
      const out = {};
      for (const name of cache.keys()) out[name] = collection(name).all();
      return out;
    },
    /** 演示数据重置：清空所有集合（保留 collection 定义惰性加载） */
    resetAll() {
      for (const name of [...cache.keys()]) {
        cache.get(name).docs = [];
        schedule(name);
      }
    },
  };
}
