# AI Native Studio · Windows 安装包使用说明

> 免安装 Node.js：安装包已内置 Node 运行时（`runtime\node.exe`），解压即用。

## 一、安装（推荐）

1. 解压 `AI-Native-Studio-1.0.0-win-x64.zip`
2. 双击 **`安装.cmd`**
3. 安装完成后会自动打开浏览器，并创建桌面 / 开始菜单快捷方式（默认安装到 `%LOCALAPPDATA%\AI Native Studio`）
4. 首次使用双击安装目录里的 **`配置密钥.cmd`**，在 `.env` 里填入你的 API Key（`NLP_BASE_URL` 可改成任意 OpenAI 兼容网关）

## 二、绿色运行（不安装）

1. 解压后直接双击 **`run.cmd`**（使用内置 Node 运行时）；
2. 或双击 `安装.cmd` 安装后再从快捷方式启动。

## 三、打开方式

- 电脑浏览器：http://127.0.0.1:8787
- 手机（同一 Wi-Fi）：查看安装控制台打印的局域网地址，或访问 `http://<电脑局域网IP>:8787`

> 手机访问需要在 Windows 防火墙允许 Node.js 的 8787 端口入站（首次启动如弹窗请选择“允许访问”）。

## 四、卸载

- 双击安装目录里的 **`卸载.cmd`**
- 或 Windows 设置 → 应用 → 找到 **AI Native Studio** → 卸载
- 卸载不会删除你手动放在别处的文件；如需保留 `data/` 数据，使用 `卸载.cmd -KeepData` 或在卸载前备份 `data` 目录。

## 五、常见问题

| 问题 | 处理 |
|---|---|
| 打开页面显示“模型供应商未配置/失败” | 编辑 `.env` 填入 API Key，保存后重启 `run.cmd` |
| 端口 8787 被占用 | 编辑 `.env` 里 `PORT=8788`，重启后访问新端口 |
| 手机打不开 | 确认同一 Wi-Fi；Windows 防火墙放行 Node；或用手机热点 + 电脑连手机热点 |
| 想换模型网关 | 改 `.env` 的 `NLP_BASE_URL` 与对应 Key，模型清单在 `src/config/models.json` |
| 数据在哪 | 安装目录下 `data/`（JSON 存储），API Key 在 `.env`，均不会上传 |

## 六、安全

- `.env`、`data/`、消息 webhook 均只保存在本机；
- 高风险动作（执行命令、操作手机等）默认需要人工审批；
- 不要把 `.env` 或 `data/` 提交到 Git / 发给他人。
