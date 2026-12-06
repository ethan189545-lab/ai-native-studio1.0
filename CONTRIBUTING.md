# 贡献指南

感谢参与 AI Native Studio！本项目坚持 **零 npm 依赖、单进程、原生 ES Modules** 的极简架构。

## 开发环境

- Node.js 22+（推荐 22/24/26）
- Windows / macOS / Linux 均可运行（手机控制仅 Windows ADB 相关功能）
- 不需要 `npm install`，不需要构建步骤

## 本地启动

```powershell
copy .env.example .env    # 填入你自己的 API Key（或先用 mock 网关）
node scripts/seed.mjs     # 首次写入演示种子数据
node server.mjs           # http://127.0.0.1:8787
```

## 测试

```powershell
# 语法检查全部模块
Get-ChildItem -Recurse -Include *.mjs,*.js | ForEach-Object { node --check $_.FullName }

# 端到端冒烟（会调用真实模型，需要 .env）
node scripts/smoke.mjs
```

CI 只做语法检查 + 离线启动探测，不消耗模型额度。

## 目录约定

| 目录 | 职责 |
|---|---|
| `src/agent/` | Agent 规划/执行/审批/团队编排 |
| `src/llm/` | 模型客户端与角色路由 |
| `src/rag/`、`src/memory/` | 检索与长期记忆 |
| `src/platform/` | 可观测、评测、提示词、反馈、设置 |
| `src/search/`、`src/machine/`、`src/notify/` | 联网搜索、本机/云电脑、消息集成 |
| `public/` | 原生 ES Modules 前端（无框架/无构建） |
| `scripts/` | 种子、冒烟、探针 |
| `packaging/` | Windows 安装包构建与安装脚本 |

## 提交规范

- 一个 PR 做一件事，描述动机与验证方式；
- 涉及模型调用的改动请附一次真实运行证据（runId / 关键日志）；
- 不要提交 `.env`、`data/`、真实 Webhook / Token；
- 新增页面/接口请同步更新 README 与 CONTRACT 文档。

## 发布安装包

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build-portable.ps1
```

产物在 `dist/`：`AI-Native-Studio-<version>-win-x64.zip`（内置 Node 运行时，解压后双击「安装.cmd」）。
