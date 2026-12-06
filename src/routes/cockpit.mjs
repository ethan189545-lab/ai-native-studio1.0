/**
 * routes/cockpit.mjs — 公司运转台聚合接口（T7，契约 CONTRACT2 §5）。
 *
 * GET /api/cockpit → { company, system, integrations, ceo, agents, edges, tasks, timeline, stats }
 * 全部字段来自真实集合与本机实时数据；无数据时为 0 / 空数组。
 */
import { getCockpitData } from '../cockpit/cockpit.mjs';

export default function register(api) {
  api.get('/api/cockpit', async () => getCockpitData());
}
