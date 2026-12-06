/**
 * chunker.mjs — 知识库文档切块。
 *
 * 规则（契约 §5.7）：每块约 600~900 字、相邻块重叠约 80 字、保留文档标题。
 * 优先在句末/段末断开，避免把一句话切成两半。
 */

const DEFAULT_SIZE = 780;
const DEFAULT_OVERLAP = 80;

/** 清理文本：统一换行、去掉零宽字符、压缩连续空行 */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findBreakPoint(window, minRatio = 0.5) {
  const searchFrom = Math.floor(window.length * minRatio);
  const slice = window.slice(searchFrom);
  const candidates = ['。', '！', '？', '；', '.', '!', '?', ';', '\n'];
  let best = -1;
  for (const mark of candidates) {
    const idx = slice.lastIndexOf(mark);
    if (idx >= 0) best = Math.max(best, idx);
  }
  if (best < 0) return -1;
  return searchFrom + best + 1;
}

/**
 * 切块。
 * @param {string} title 文档标题（保留在每个块前面，便于检索定位）
 * @param {string} text 正文
 * @param {{size?:number, overlap?:number}} options
 * @returns {{index:number, title:string, text:string}[]}
 */
export function chunkText(title, text, options = {}) {
  const size = Math.max(200, Number(options.size) || DEFAULT_SIZE);
  const overlap = Math.max(0, Math.min(size / 3, Number(options.overlap ?? DEFAULT_OVERLAP)));
  const docTitle = String(title || '').trim();
  const content = cleanText(text);
  if (!content) return [];

  const chunks = [];
  let start = 0;
  let guard = 0;
  while (start < content.length && guard < 10000) {
    guard += 1;
    let end = Math.min(content.length, start + size);
    if (end < content.length) {
      const window = content.slice(start, end);
      const breakAt = findBreakPoint(window);
      if (breakAt > 0) end = start + breakAt;
    }
    const piece = content.slice(start, end).trim();
    if (piece) {
      chunks.push({
        index: chunks.length,
        title: docTitle,
        text: docTitle ? `【${docTitle}】\n${piece}` : piece,
      });
    }
    if (end >= content.length) break;
    const nextStart = Math.max(end - overlap, start + 1);
    start = nextStart;
  }
  return chunks;
}
