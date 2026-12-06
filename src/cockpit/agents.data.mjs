/**
 * agents.data.mjs — 公司运转台的 7 个 Agent 角色定义（T7）。
 *
 * 只定义「角色」与「归属口径」，不定义任何业务数字：
 *   - icon 使用 public/index.html 中已存在的 SVG symbol 名（core.js 的 icon() 会加 `i-` 前缀）；
 *   - role 表示该 Agent 在 models.json 中扮演的路由角色，providerId/modelId 由后端按真实目录解析；
 *   - keywords 用于把最近 runs 粗略归属到某个 Agent（前端/接口会标注 inferred）。
 * 所有指标均由 src/cockpit/cockpit.mjs 从真实集合聚合，无数据即为 0。
 */

export const COMPANY = {
  name: 'AI Native Studio',
  tagline: '原生智能公司运转台',
};

export const AGENTS = [
  {
    id: 'ceo',
    name: 'CEO Agent',
    subtitle: '整体调度 · 拆解目标',
    icon: 'spark',
    accent: '#ff8a4c',
    role: 'planner',
    description: '理解老板目标，拆解任务、分配 Agent、汇总结果并对最终交付负责。',
    headline: '全局调度',
    keywords: ['目标', '规划', '计划', '调度', '拆解', '团队', '汇报', '战略', '优先级'],
    kpiNote: '运行数取全部运行（含团队模式）；在线数为已配置 Agent 数',
  },
  {
    id: 'ecommerce',
    name: '电商 Agent',
    subtitle: '选品 · 投放 · 复盘',
    icon: 'zap',
    accent: '#ff9a62',
    role: 'executor',
    description: '负责选品分析、广告投放策略、商品文案与运营数据复盘。',
    headline: '本周运营',
    keywords: ['电商', '选品', '投放', '商品', '店铺', '淘宝', '京东', '拼多多', '直播', '转化率', 'GMV', '广告'],
  },
  {
    id: 'content',
    name: '内容 Agent',
    subtitle: '选题 · 创作 · 分发',
    icon: 'edit',
    accent: '#ffb36b',
    role: 'composer',
    description: '负责内容选题、长文/短视频脚本创作、多平台分发与内容数据复盘。',
    headline: '内容排期',
    keywords: ['内容', '选题', '文章', '文案', '脚本', '短视频', '小红书', '公众号', '写作', '标题', '发布'],
  },
  {
    id: 'opensource',
    name: '开源 Agent',
    subtitle: '调研 · 复刻 · 贡献',
    icon: 'code',
    accent: '#6ee7b7',
    role: 'executor',
    description: '跟踪开源项目、阅读源码、复刻实现并向社区提交贡献。',
    headline: '项目调研',
    keywords: ['开源', '仓库', '源码', 'GitHub', 'issue', 'PR', '复刻', '框架', '代码', '实现', '依赖', '架构'],
  },
  {
    id: 'invest',
    name: '投资 Agent',
    subtitle: '研究 · 尽调 · 组合',
    icon: 'activity',
    accent: '#7dd3fc',
    role: 'critic',
    description: '做行业研究、标的尽调、风险审查与投资组合跟踪。',
    headline: '标的跟踪',
    keywords: ['投资', '行业', '公司', '估值', '财务', '研报', '基金', '股票', '尽调', '风险', '市场'],
  },
  {
    id: 'ops',
    name: '运营 Agent',
    subtitle: '增长 · 数据 · 自动化',
    icon: 'settings',
    accent: '#c4b5fd',
    role: 'subagent',
    description: '负责增长实验、数据看板、流程自动化与本机/云电脑运维。',
    headline: '系统巡检',
    keywords: ['运营', '增长', '数据', '指标', '转化', '自动化', '脚本', '监控', '部署', '服务器', '本机', 'SSH', '云电脑'],
  },
  {
    id: 'assistant',
    name: '助理 Agent',
    subtitle: '日常事务 · 提醒 · 归档',
    icon: 'chat',
    accent: '#f9a8d4',
    role: 'memory',
    description: '处理日常问答、日程提醒、资料整理与长期记忆维护。',
    headline: '日常支持',
    keywords: ['提醒', '日程', '会议', '整理', '归档', '总结', '记录', '待办', '记忆', '通知', '你好', '你是谁'],
  },
];

export const AGENT_BY_ID = new Map(AGENTS.map((agent) => [agent.id, agent]));

/** 团队连接线：CEO 居中调度其余 6 个 Agent */
export const EDGES = AGENTS.filter((agent) => agent.id !== 'ceo').map((agent) => ['ceo', agent.id]);
