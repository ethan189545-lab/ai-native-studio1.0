/**
 * tokenizer.mjs — 面向 BM25 词法检索的中英文分词（零依赖）。
 *
 * 中文按「单字 + 相邻二元组」切分，英文/数字按词切分并小写化。
 * 这样无需词典即可获得可用的中文词法召回，符合契约「BM25 词法检索，禁止声称向量检索」。
 */

const LATIN_RE = /[a-z0-9][a-z0-9_+\-./#]*/g;
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;

/** 归一化文本：统一小写、压缩空白 */
export function normalizeText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3000\s]+/g, (m) => (m.includes('\n') ? '\n' : ' '))
    .toLowerCase();
}

/**
 * 分词：返回 token 数组（保留重复，用于词频）。
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  if (!text) return [];
  const source = normalizeText(text);
  const tokens = [];
  for (const m of source.matchAll(LATIN_RE)) tokens.push(m[0]);
  for (const m of source.matchAll(CJK_RUN_RE)) {
    const run = m[0];
    for (let i = 0; i < run.length; i += 1) tokens.push(run[i]);
    for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2));
  }
  return tokens;
}

/** 词频表 */
export function termFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  return tf;
}

/** 去重 token 集合 */
export function tokenSet(text) {
  return new Set(tokenize(text));
}

/** 计算两个文本的词法重合度（0~1，用于记忆召回/简单重排） */
export function overlapScore(queryText, targetText) {
  const q = [...tokenSet(queryText)];
  if (!q.length) return 0;
  const target = tokenSet(targetText);
  let hit = 0;
  for (const t of q) if (target.has(t)) hit += 1;
  return hit / q.length;
}
