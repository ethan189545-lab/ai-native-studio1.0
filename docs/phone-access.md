# 手机访问与手机控制指南

AI Native Studio 支持两种"用手机"的方式：

1. **手机访问产品**：手机浏览器打开电脑上的工作台（同一 Wi-Fi），并可"添加到主屏幕"当 App 用；
2. **手机控制（ADB）**：在电脑上实时镜像 Android 手机屏幕、点击/滑动/输入、打开应用，还可以让 AI Agent 通过 `phone_*` 工具操作手机。

> 运行前提：电脑已安装 Node.js（≥ 22），在项目目录执行 `node server.mjs`，默认地址 `http://127.0.0.1:8787`，服务同时监听 `0.0.0.0` 供局域网访问。

---

## 一、同一 Wi-Fi 手机访问

### 1. 启动服务并查看局域网地址

在项目根目录执行：

```powershell
node server.mjs
```

启动横幅会打印：

```
本地:   http://127.0.0.1:8787
局域网: http://192.168.1.23:8787   ← 手机访问
```

也可以打开页面的「手机控制」页，顶部「手机访问」卡会列出所有局域网地址（来源 `GET /api/system` 的 `lanUrls`），并提供「复制」按钮。

### 2. 手机浏览器打开

- 手机和电脑连接**同一个 Wi-Fi / 局域网**；
- 手机浏览器地址栏输入上面的局域网地址（**注意端口号**，例如 `http://192.168.1.23:8787`）；
- 不要在手机上用 `127.0.0.1` 或 `localhost`，那指向手机自己。

### 3. Windows 防火墙放行（第一次访问打不开时）

Windows 防火墙默认可能拦截 Node.js 的入站连接。任选一种方式：

**方式 A：弹窗允许**（最简单）

第一次启动服务时若弹出「Windows 安全中心警报」，勾选「专用网络」并点击「允许访问」。

**方式 B：命令行放行（管理员 PowerShell）**

```powershell
New-NetFirewallRule -DisplayName "AI Native Studio 8787" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Private
```

**方式 C：临时排查**

在另一台电脑/手机 `ping 电脑IP` 确认网络互通；若路由器开启了"AP 隔离/访客网络隔离"，同一 Wi-Fi 下设备也互相不可见，需要在路由器关闭该功能，或换到同一主网络。

### 4. 验证

手机上能打开工作台、切换「工作台 / 知识库 / 手机控制」等页面即成功。局域网地址来自系统的非回环 IPv4 网卡，如果列表为空，请确认电脑已连 Wi-Fi 或网线后刷新页面。

---

## 二、PWA：添加到主屏幕

项目已提供 `public/manifest.webmanifest`（`display: standalone`、`start_url: "/"`、图标 `/icons/icon.svg`）以及页面 `<link rel="manifest">`。

**Android（Chrome / Edge）**

1. 手机浏览器打开局域网地址；
2. 点击右上角菜单「⋮」；
3. 选择「添加到主屏幕」或「安装应用」，确认后桌面会出现 AI Native Studio 图标。

**iOS（Safari）**

1. Safari 打开局域网地址；
2. 点击底部「分享」按钮；
3. 选择「添加到主屏幕」并确认。

「手机控制」页顶部也会显示安装入口：浏览器支持自动安装时会弹出系统安装提示，否则展示手动步骤弹窗。

> 说明：当前版本没有注册 Service Worker（离线缓存/安装增强），因此部分浏览器可能不出现自动"安装"提示；手动「添加到主屏幕」始终可用，打开后同样以 standalone 模式全屏显示。

---

## 三、USB 调试连接（设备镜像/远程操作的前提）

### 1. 手机开启开发者选项与 USB 调试

不同品牌路径略有差异，通用步骤如下：

1. 手机「设置 → 关于手机」，连续点击「版本号」7 次，直到提示"您已处于开发者模式"（部分机型需先开启「开发者选项」开关）；
2. 进入「设置 → 系统 → 开发者选项」（或「设置 → 更多设置 → 开发者选项」）；
3. 打开「USB 调试」；
4. 用**支持数据传输**的 USB 数据线把手机连到电脑（纯充电线可能不被识别）。

### 2. 授权电脑

手机弹出「允许 USB 调试吗？」时点击「允许」，建议勾选"始终允许来自这台计算机"。如果误点了拒绝，可在「开发者选项 → 撤销 USB 调试授权」后重新插拔数据线。

### 3. 刷新设备

回到「手机控制」页点击「刷新设备」；设备列表出现手机（状态徽标「已连接」）即可看到设备镜像。

也可以在终端验证：

```powershell
..\scrcpy\scrcpy-win64-v5.0.1\adb.exe devices -l
```

正常输出示例：

```
List of devices attached
R58M1234567    device product:beyond1 model:SM_G9730 device:beyond1 transport_id:1
```

状态含义：

| 状态 | 含义 | 处理 |
|---|---|---|
| `device` | 已连接且已授权 | 可直接使用 |
| `unauthorized` | 未授权 | 看手机上的授权弹窗并允许 |
| `offline` | 离线 | 重新插拔数据线 / 重启 adb |
| `no permissions` | 权限不足（Linux） | 配置 udev 规则或使用 sudo |

### 4. adb 路径探测顺序

后端 `src/devices/adb.mjs` 按以下顺序查找 adb，找到一个可用即停止：

1. 环境变量 `ANS_ADB_PATH` 指向的 adb 可执行文件；
2. 项目同级的 scrcpy 目录：`../scrcpy/scrcpy-win64-v5.0.1/adb.exe`（本机推荐）；
3. `ANDROID_HOME` / `ANDROID_SDK_ROOT` 下的 `platform-tools/adb(.exe)`；
4. 常见 SDK 路径（Windows：`%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe` 等）；
5. 系统 `PATH` 中的 `adb`。

「手机控制」页的「ADB 状态」卡会显示实际使用的路径、来源和版本；找不到 adb 时给出配置引导，不会报错。

---

## 四、无线 ADB 连接（不再需要数据线）

首次授权必须通过 USB 完成，之后可切换为无线：

1. 用 USB 连接手机并在手机上允许调试（见上一节）；
2. 在电脑终端执行，让手机开启无线调试端口（默认 5555）：

   ```powershell
   ..\scrcpy\scrcpy-win64-v5.0.1\adb.exe tcpip 5555
   ```

3. 查看手机 IP：手机「设置 → WLAN → 当前网络 → IP 地址」（例如 `192.168.1.8`）；
4. 在「手机控制」页「无线连接」输入 `192.168.1.8:5555` 点击「连接」（等价于 `adb connect 192.168.1.8:5555`）；也可以直接用界面输入 `IP`（省略端口默认 5555）；
5. 连接成功后设备列表出现「无线」徽标设备，此时可以拔掉数据线。

**Android 11+ 的无线调试**：开发者选项中还提供「无线调试 → 使用配对码配对设备」，需要用 `adb pair IP:端口` + 配对码完成配对（本项目界面暂未提供 pair 输入，请在终端手动执行），配对后再 `adb connect`。

断开无线连接（终端执行）：

```powershell
..\scrcpy\scrcpy-win64-v5.0.1\adb.exe disconnect 192.168.1.8:5555
```

> 后端 `src/devices/adb.mjs` 已实现 `disconnect(serial)` 供 Agent 工具复用；当前 REST 契约未开放 disconnect 路由。

---

## 五、没有连接手机时能做什么？

「手机控制」页在没有设备时不会报错，而是：

- 顶部仍展示**手机访问地址**与复制按钮，手机可正常打开工作台；
- 「ADB 状态」卡显示 adb 是否可用、路径、版本；未安装时给出三种配置方式；
- 设备镜像区域展示 **USB 调试引导**（开发者选项 → USB 调试 → 授权 → 刷新）和无线连接命令；
- 「无线连接」表单可正常提交并给出中文错误提示（例如未开 `adb tcpip` 时提示如何开启）；
- 「让 AI 操作手机」仍可跳转工作台预填目标，AI 会在执行 `phone_*` 工具时提示你先连接设备。

只有**截图、点击、滑动、输入、打开应用**等需要真实设备的操作会在无设备时返回结构化中文错误，界面将其显示为提示/引导，而不是崩溃。

---

## 六、让 AI 操作手机

1. 设备连接成功后，在「手机控制」页底部「让 AI 操作手机」输入目标，例如：
   - 「打开设置，进入 WLAN 页面并截图告诉我当前 Wi-Fi」
   - 「返回桌面，然后打开计算器应用」
   - 「在手机浏览器打开 https://example.com 并截图」
2. 点击「让 AI 操作手机」，页面跳转 `#/console?goal=...` 并预填目标；
3. Agent 规划步骤后调用 `phone_*` 工具（`phone_devices` / `phone_screenshot` 只读；`phone_tap` / `phone_swipe` / `phone_text` / `phone_key` / `phone_open_app` 等按风险分级，可能触发审批卡）；
4. 在审批卡中「批准/拒绝」；执行过程可在工作台右侧上下文栏查看工具调用时间线。

ADB 属于高权限通道，所有高风险操作都应经过审批，审计记录由平台层落库。

---

## 七、故障排查

| 现象 | 可能原因 | 处理 |
|---|---|---|
| 手机打不开局域网地址 | 电脑/手机不同网段；防火墙拦截；路由器 AP 隔离 | 同一 Wi-Fi、放行 8787 端口、关闭 AP 隔离 |
| `lanUrls` 为空 | 电脑无局域网 IPv4 | 连接 Wi-Fi/网线后刷新页面 |
| ADB 状态显示"未检测到 ADB" | adb 不在探测路径 | 放到 `../scrcpy/scrcpy-win64-v5.0.1/adb.exe`，或设置 `ANS_ADB_PATH`，或安装 platform-tools 加入 PATH |
| `adb devices` 报 `cannot open ...adb.log: Permission denied` | 系统临时目录权限受限 | 本项目已自动把 adb 子进程的 `TEMP/TMP` 指向 `data/adb-tmp`；如仍失败，重启服务后重试 |
| 设备显示 `unauthorized` | 手机未授权调试 | 手机弹窗点「允许」；或撤销授权后重新插拔 |
| 设备显示 `offline` | USB 连接不稳定 / adb 服务异常 | 换数据线/接口，关闭其他手机助手，重启服务后刷新 |
| 截图返回 JSON 错误 | 设备锁屏安全界面、屏幕关闭、系统限制截屏 | 先点「唤醒/解锁」，或手动亮屏后重试 |
| 点击位置偏移 | 手机旋转/分辨率变化 | 页面每次截图按图片实际尺寸换算坐标，请等最新截图出现后再点；旋转后刷新截图 |
| 输入中文无效 | Android `input text` 只支持 ASCII | 中文请在手机上用输入法输入；界面已给出提示 |
| 多台设备同时连接 | 无法确定目标 | 在设备列表中选中要操作的一台（后续会带 `serial` 调用） |
| 端口 5037 被占用 | 其他 adb/手机助手占用 | 关闭其他手机助手（豌豆荚、手机管家等）或重启 adb |

---

## 八、安全建议

- ADB 拥有接近手机 root 的操作能力：**只连接你信任的手机**，用完及时拔线/断开无线调试；
- 本服务建议**只在可信局域网内使用**，不要通过端口映射/内网穿透把 8787 或 5037 暴露到公网；
- 不要在同网段的公共 Wi-Fi 上开启无线 ADB；
- 操作类接口不接收任何密钥参数，也不会在日志/响应中输出模型 API Key。

---

## 九、接口速查（curl 示例）

以下假设服务运行在 `http://127.0.0.1:8787`：

```powershell
# 设备总状态：adbAvailable / adbPath / adbVersion / devices / lanUrls / guide
curl http://127.0.0.1:8787/api/devices/status

# 强制重新探测 adb 与设备
curl -X POST http://127.0.0.1:8787/api/devices/refresh -H "Content-Type: application/json" -d "{}"

# 无线连接
curl -X POST http://127.0.0.1:8787/api/devices/connect -H "Content-Type: application/json" -d "{\"host\":\"192.168.1.8\",\"port\":5555}"

# 设备信息（型号/品牌/Android 版本/分辨率/电池/前台应用）
curl http://127.0.0.1:8787/api/devices/emulator-5554/info

# 截图（成功返回 image/png 二进制；失败返回 JSON {ok:false,error}）
curl -o shot.png http://127.0.0.1:8787/api/devices/emulator-5554/screenshot

# 远程操作：点击 (540,1200)、滑动、输入、按键、打开应用、打开链接
curl -X POST http://127.0.0.1:8787/api/devices/emulator-5554/action -H "Content-Type: application/json" -d "{\"action\":\"tap\",\"params\":{\"x\":540,\"y\":1200}}"
curl -X POST http://127.0.0.1:8787/api/devices/emulator-5554/action -H "Content-Type: application/json" -d "{\"action\":\"swipe\",\"params\":{\"x1\":540,\"y1\":1800,\"x2\":540,\"y2\":600,\"duration\":300}}"
curl -X POST http://127.0.0.1:8787/api/devices/emulator-5554/action -H "Content-Type: application/json" -d "{\"action\":\"open_app\",\"params\":{\"app\":\"com.android.settings\"}}"
```

支持的操作（`action`）：`tap` / `swipe` / `text` / `key` / `open_app` / `open_url` / `home` / `back` / `recents` / `wake` / `unlock`。

---

## 附：相关文件

| 文件 | 作用 |
|---|---|
| `src/devices/adb.mjs` | ADB 桥：路径探测、设备列表、截图、点击/滑动/输入/按键/应用/链接、无线连接、设备信息；全部 `execFile` + 参数数组，失败返回中文 `{ok:false,reason}` |
| `src/routes/devices.mjs` | REST 路由（CONTRACT §4 devices），截图返回 PNG 二进制 |
| `public/js/devices.js` | 手机控制台页面（镜像轮询、坐标换算、快捷操作、手机访问/PWA、AI 跳转） |
| `public/css/devices.css` | 页面样式（深色专业风 + 手机响应式） |
| `public/manifest.webmanifest` / `public/icons/icon.svg` | PWA 清单与图标 |
