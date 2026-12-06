# AI Native Studio 桌面版（Electron）

## Windows

- `AI-Native-Studio-1.0.0-Setup.exe`：双击安装，创建桌面/开始菜单快捷方式，打开原生应用窗口。
- 配置 Key：`%APPDATA%\AI Native Studio\.env`（首次启动自动生成）
- 数据目录：`%APPDATA%\AI Native Studio\data`
- 卸载：Windows 设置 → 应用 → AI Native Studio（或安装目录 `卸载 AI Native Studio.cmd`）

## Linux（v1.1）

```bash
tar -xzf AI-Native-Studio-1.1-linux-x64.tar.gz
cd AI-Native-Studio-1.1-linux-x64
bash install-linux.sh
```

- 启动：应用菜单「AI Native Studio」或 `~/.local/share/ai-native-studio-app/ai-native-studio.sh`
- 配置 Key：`~/.config/AI Native Studio/.env`（首次启动自动生成）
- 数据：`~/.config/AI Native Studio/data`
- 部分发行版运行 Electron 需要 `--no-sandbox`（启动器已带）

## macOS（v1.2）

```bash
tar -xzf AI-Native-Studio-1.2-macos.tar.gz
cd AI-Native-Studio-1.2-macos
cp -R "AI Native Studio.app" "$HOME/Applications/"
open "$HOME/Applications/AI Native Studio.app"
```

- 未签名应用首次打开：右键 App → 打开；或 `xattr -dr com.apple.quarantine "AI Native Studio.app"`
- 配置 Key：`~/Library/Application Support/AI Native Studio/.env`
- 数据：`~/Library/Application Support/AI Native Studio/data`

## 说明

- 桌面版内置 Node 后端，但仍是**本地运行**：模型调用需要你在 `.env` 填自己的 OpenAI 兼容网关 Key。
- 后端只监听 `127.0.0.1`（桌面窗口内部），不暴露到公网。
- 手机控制（ADB）需要本机安装 `adb` 并授权设备；网页版功能仍可通过 `node server.mjs` 启动（监听 0.0.0.0 供手机访问）。
