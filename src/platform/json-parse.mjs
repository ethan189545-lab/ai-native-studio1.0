/**
 * json-parse.mjs — 容错的 JSON 解析（用于 LLM 结构化输出）。
 *
 * 模型常出现这些情况：```json 围栏、前后解释文字、字符串值里有裸换行、
 * 甚至返回内容里本身包含 Markdown 代码块（提示词文本里带 ```ui 规范）。
 * 因此策略是：
 *   1) 先尝试整体 JSON.parse；
 *   2) 只剥离"首尾包裹"的代码围栏；
 *   3) 取第一个 { 到最后一个 } 之间的内容解析；
 *   4) 修复字符串内裸控制字符后再解析；
 *   5) 仍失败返回 null（调用方自行降级，不伪造数据）。
 */

function extractBalanced(text) {
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  return text.slice(first, last + 1);
}

/** 把字符串内部的裸换行/制表符转义，修复非法 JSON */
function repairControlChars(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * 尽力从模型输出中解析出 JSON 对象。
 * @param {string} text
 * @returns {object|null}
 */
export function parseJsonLoose(text) {
  if (text === undefined || text === null) return null;
  let s = String(text).trim();
  if (!s) return null;

  // 1) 整体就是 JSON
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      return typeof parsed === 'object' && parsed !== null ? parsed : null;
    } catch {
      /* 继续尝试 */
    }
  }

  // 2) 仅剥离首尾包裹的代码围栏（不吞掉内容中部的 ```，提示词正文可能自带代码块）
  const wrapped = s.match(/^```(?:json|JSON)?\s*([\s\S]*?)```\s*$/);
  if (wrapped) s = wrapped[1].trim();

  // 3) 取第一个 { 到最后一个 } 之间的内容
  const candidate = extractBalanced(s) || s;
  try {
    const parsed = JSON.parse(candidate);
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    /* 继续尝试 */
  }

  // 4) 修复字符串内裸控制字符
  try {
    const parsed = JSON.parse(repairControlChars(candidate));
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

/** 提取文本里的 JSON 代码块（用于 ```ui / ```meta 等场景，仅取第一个匹配） */
export function extractCodeBlock(text, language) {
  if (!text) return null;
  const pattern = new RegExp('```' + (language || '') + '\\s*([\\s\\S]*?)```', 'i');
  const match = String(text).match(pattern);
  return match ? match[1].trim() : null;
}
