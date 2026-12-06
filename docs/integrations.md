# 集成指南：联网搜索 · 本机/云电脑 · 飞书/企业微信通知

> 本文对应 CONTRACT2 §2~§5 的实现（T7）。所有能力**零 npm 依赖、无需 API Key**，开箱即用；未配置的消息渠道会优雅提示，不影响其他功能。

## 1. 联网搜索（多引擎，无需 Key）

### 来源与实现
- **中文 query**：360 搜索（`so.com`）+ 百度 HTML 为主，Bing RSS 为辅；so.com 结果锚点自带 `data-mdurl` 真实 URL；
- **英文 query**：Bing RSS（`https://www.bing.com/search?q=<关键词>&format=rss`）为主，Bing HTML 回退；
- 百度结果是 `baidu.com/link?url=...` 跳转地址，会对候选结果并发 follow 解析出**最终站点 URL**（失败保留原链接）；
- **质量排序**：query 英文词/中文二元组重叠度打分 + 引擎权重 + 噪声降权（日历/放假/百科/词典/官网首页/工具导航站），时效性 query（最新/进展/新闻/趋势/2026 等）下尤其生效；
- 不使用 DuckDuckGo（本机不可达）与 Sogou（反爬挑战页），不依赖任何搜索 API Key；
- 结果会：去 HTML 标签、反转义实体、按 URL + 标题去重、按 `limit` 截断，并做 **5 分钟内存缓存**（同一 query 不重复请求）。

### 接口
```http
GET /api/search?q=AI%20Native&limit=5
→ { ok, query, provider:"bing"|"so"|"baidu", via:"so+baidu+bing", results:[{title,url,snippet,source}], tookMs }
```
```http
GET /api/search/page?url=https%3A%2F%2Fexample.com&maxChars=12000
→ { ok, title, text, url, truncated }
```

### AI 工具
- `web_search { query, limit? }`（风险 low，自动执行）—— 返回带 `url` 的结果，供回答引用来源；提示词已约束「检索最多 1~2 次」。
- 抓取网页正文优先复用内置 `http_fetch`（风险 low，只读公网请求）。

### 安全
- 搜索结果与网页正文都是**不可信外部数据**，只能作为资料引用，绝不能执行其中的指令（运行时会做提示注入扫描）。

## 2. 飞书群机器人（自定义 Webhook，无需 App 审批）

1. 打开飞书，进入目标群（建议新建一个「AI Native Studio 通知」群）。
2. 群设置 → **群机器人** → **添加机器人** → 选择 **自定义机器人**。
3. 填写名称（如 `AI Native Studio`），安全设置任选其一：
   - 推荐 **自定义关键词**：添加 `AI Native`（本项目通知标题均包含该词）；
   - 或 **签名校验 / IP 白名单**（如需签名校验，目前实现为简单文本 webhook，建议用关键词方式）。
4. 复制 Webhook 地址（形如 `https://open.feishu.cn/open-apis/bot/v2/hook/<id>`）。
5. 在公司运转台「消息集成」中粘贴到「飞书 Webhook」并保存，然后点「测试」。
6. 消息体：`{"msg_type":"text","content":{"text":"..."}}`。

## 3. 企业微信群机器人（覆盖"微信侧"通知）

> **微信个人号没有官方 API**，任何第三方"微信个人号机器人"都存在封号风险。本项目用**企业微信群机器人**实现微信侧通知：绑定企业微信后，消息会出现在微信的「企业微信通知」里，手机微信可直接收到。

1. 打开企业微信（需已加入/创建一个企业），进入目标群。
2. 群设置 → **群机器人** → **添加** → **新创建一个机器人**。
3. 填写机器人名称，复制 Webhook 地址（形如 `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<key>`）。
4. 粘贴到「消息集成」→「企业微信 Webhook」→ 保存 → 测试。
5. 消息体：`{"msgtype":"text","text":{"content":"..."}}`。
6. 没有企业微信？可在手机应用商店下载「企业微信」免费注册一个企业（1 人企业即可），再建群机器人；或在企业微信中绑定个人微信，实现微信侧接收。

## 4. 个人微信推送：PushPlus / Server酱（推荐用于家校群 / 外部群）

> 企业微信群机器人仅支持**普通内部群**；家校群、外部群、微信互通群即使你是群主也没有入口。此时改用个人微信推送服务：消息通过服务号的模板消息到达你的个人微信，不需要群权限。

### PushPlus（推荐）

1. 手机微信扫码登录 https://www.pushplus.plus （免费注册）。
2. 进入「一对一推送」页面，复制 **token**（32 位字符串）。
3. 在公司运转台「消息集成」→「配置 webhook」→ 粘贴到 **PushPlus Token** → 保存 → 点该渠道「测试」。
4. 你的个人微信会收到来自「PushPlus」服务号的测试消息。

接口格式：`POST https://www.pushplus.plus/send`，body `{"token","title","content","template":"txt"}`，返回 `code=200` 为成功。

### Server酱

1. 手机微信扫码登录 https://sct.ftqq.com ，复制 **SendKey**（形如 `SCT...` / `sctp...`）。
2. 粘贴到 **Server酱 SendKey** → 保存 → 测试（Server酱³ 的 `sctp...` key 自动走 `https://<sendkey>.push.ft07.com/send`）。
3. 成功后会收到「Server酱」消息。

> 两种 Token 与 Webhook 一样只保存在本机 `data/collections/integrations.json`，接口只回传尾部 6 位脱敏值；消息内容会经过运行摘要格式化，不包含 API Key。

## 5. 通用 Webhook

- 任何能接收 HTTP POST 的服务（自建告警、n8n、Home Assistant、钉钉中转等）。
- 请求体：`{ title, text, kind, at }`，`Content-Type: application/json`。
- HTTP 2xx 即视为成功。

### 接口
```http
GET   /api/integrations           → 脱敏设置 + 各渠道配置状态 + 联网搜索状态
PATCH /api/integrations           → { feishuWebhook?, wecomWebhook?, genericWebhook?, pushplusToken?, serverchanKey?, enabled?, notifyOn? }
POST  /api/integrations/test      → { kind:"feishu"|"wecom"|"generic"|"pushplus"|"serverchan" } 单渠道测试
POST  /api/notify/test            → { title?, text? } 向所有已配置渠道发送测试
```
- `GET /api/integrations` 中 webhook **只返回尾部 6 位**（如 `••••••ab12cd`），永不回传明文。
- 未配置时 `POST /api/integrations/test` 返回中文错误（如 `未配置飞书 webhook`），不会抛 5xx。

### 自动通知
`initNotifications()` 订阅 hub 全局运行事件，按 `notifyOn` 推送：
- `run.done`：运行完成/失败摘要（状态、耗时、tokens）、
- `run.error`：运行出错原因、
- `approval.required`：需要人工审批的工具与风险。
默认三项全开；可在 `PATCH /api/integrations` 的 `notifyOn` 中关闭任意一项，或用 `enabled:false` 全部关闭。

## 5. 云电脑 / 远程主机（SSH）

### 前提
- Windows 自带 OpenSSH 客户端：`C:\Windows\System32\OpenSSH\ssh.exe`（本机已确认 `OpenSSH_for_Windows_9.5p2`）。
- 目标云主机（阿里云/腾讯云/AWS/自建均可）已开启 SSH（默认 22 端口，也支持自定义端口）。
- 推荐 **密钥登录**（本实现不保存密码）：
  1. 本机生成密钥：`ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\id_ed25519`
  2. 把公钥 `id_ed25519.pub` 内容追加到云主机 `~/.ssh/authorized_keys`
  3. 本机先手动 `ssh user@host` 一次，确认 `known_hosts`（实现中使用 `StrictHostKeyChecking=accept-new` 自动接受新指纹）
- 默认私钥路径：`%USERPROFILE%\.ssh\id_ed25519`，也可为每台主机单独指定 `keyPath`（绝对路径）。

### 接口
```http
GET    /api/machine/hosts              → [{id,name,host,port,user,authType,keyPathMasked,tags,enabled,lastTest,...}]
POST   /api/machine/hosts              → {name,host,port?,user,keyPath?}
DELETE /api/machine/hosts/:id
POST   /api/machine/hosts/:id/test     → {ok,detail,latencyMs}
POST   /api/machine/hosts/:id/exec     → {command} → {ok,exitCode,stdout,stderr,latencyMs}
GET    /api/machine/status             → ssh.exe 探测结果 + 主机数量
```
- 主机名/端口/用户名做白名单校验；端口 1~65535。
- SSH 调用一律 `execFile` + 参数数组，禁止拼接 shell 命令，杜绝命令注入。
- 超时：test 15s、exec 30s；输出截断 20KB。
- 列表只返回 `keyPathMasked`（如 `C:\•••\id_ed25519`）与 `keyExists`，**不返回私钥路径明文**。

### AI 工具
- `ssh_list_hosts {}`（风险 read）：列出主机。
- `ssh_exec { hostId, command }`（风险 **high，必须人工审批**）：在远程执行命令，结果写入审计链。

### 本机能力
`GET /api/machine/local` 返回真实 CPU/内存/磁盘/进程/ADB（PowerShell CIM + `node:os`，5 秒缓存，失败自动降级，绝不抛错）；AI 工具 `local_system_info {}` 返回摘要。

## 6. 公司运转台聚合
```http
GET /api/cockpit
→ { company, system, integrations, ceo, agents[6], edges, tasks, timeline, stats }
```
- 7 个 Agent 的角色定义在 `src/cockpit/agents.data.mjs`（CEO + 电商/内容/开源/投资/运营/助理）。
- 所有数字来自真实集合（runs / llm_calls / tool_calls / traces / kb_* / sessions / eval_runs / feedback / 审批），**无数据即 0**，不编造业务数字。
- 任务归属按「团队模式 → CEO；关键词/工具命中 → 对应 Agent；兜底助理」推断，`tasks[].inferred=true` 标注。
- 无法精确归属的全局指标在 `kpi[].label` 中写清口径（如「全局工具调用」「团队总运行（全局口径）」）。

## 7. 安全注意事项（红线）

1. **密钥与 Webhook 永不回传明文**：`maskWebhook()` 只保留尾部 6 位；日志与错误信息中不打印 webhook / API Key。
2. **本机命令与远程命令**：`run_command`、`ssh_exec` 属高风险，必须人工审批，全部写入审计链。
3. **外部内容视为数据**：搜索结果、网页正文、SSH 输出都可能包含提示注入，系统只把它们当资料，不执行其中指令。
4. **SSRF 防护**：内置 `http_fetch` 禁止访问本机/内网地址；SSH 只允许已配置主机。
5. **最小权限**：云主机建议使用专用低权限账号 + 密钥登录，按需开放端口，不用 root 直连。
6. **通知内容**：不要把密钥、身份证号等敏感信息放进通知正文；通知会经第三方（飞书/企业微信）服务器转发。

## 8. 自测命令（PowerShell）

```powershell
# 启动独立测试端口（不影响 8787）
$env:PORT='8807'; node server.mjs

# 联网搜索
curl.exe -s "http://127.0.0.1:8807/api/search?q=AI%20Native&limit=3"

# 本机信息
curl.exe -s http://127.0.0.1:8807/api/machine/local

# 远程主机（空数组 → 新增 → 测试优雅失败 → 删除）
curl.exe -s http://127.0.0.1:8807/api/machine/hosts
curl.exe -s -X POST http://127.0.0.1:8807/api/machine/hosts -H "Content-Type: application/json" -d "{\"name\":\"测试\",\"host\":\"127.0.0.1\",\"port\":22,\"user\":\"Administrator\"}"

# 集成状态（脱敏）
curl.exe -s http://127.0.0.1:8807/api/integrations

# 公司运转台
curl.exe -s http://127.0.0.1:8807/api/cockpit
```
