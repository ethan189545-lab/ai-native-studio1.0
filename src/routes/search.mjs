/**
 * routes/search.mjs — 联网搜索接口（T7）。
 *
 * GET /api/search?q=&limit=  → { ok, query, provider:'bing', results:[{title,url,snippet,source}], tookMs, error? }
 * GET /api/search/page?url=  → { ok, title?, text, url, error? }（抓取网页正文，供研究/深读）
 */
import { badRequest } from '../platform/errors.mjs';
import { fetchPageText, webSearch } from '../search/web-search.mjs';

export default function register(api) {
  api.get('/api/search', async (ctx) => {
    const query = String(ctx.query.get('q') || '').trim();
    if (!query) throw badRequest('请提供搜索关键词参数 q');
    const rawLimit = Number(ctx.query.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(10, Math.floor(rawLimit)) : 5;
    return webSearch(query, { limit });
  });

  api.get('/api/search/page', async (ctx) => {
    const url = String(ctx.query.get('url') || '').trim();
    if (!url) throw badRequest('请提供网页地址参数 url');
    const rawMax = Number(ctx.query.get('maxChars'));
    const maxChars = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(50000, Math.floor(rawMax)) : 12000;
    return fetchPageText(url, { maxChars });
  });
}
