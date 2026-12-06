#!/bin/bash
# AI Native Studio · macOS 桌面版安装（双击运行）
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
TARGET="$HOME/Applications"
mkdir -p "$TARGET"
APP="$SRC/AI Native Studio.app"
if [ ! -d "$APP" ]; then
  echo "未找到 AI Native Studio.app，请确认在解压目录中运行本脚本。"
  read -r -p "按回车退出..." _ || true
  exit 1
fi
rm -rf "$TARGET/AI Native Studio.app"
cp -R "$APP" "$TARGET/"
chmod -R +x "$TARGET/AI Native Studio.app/Contents/MacOS" 2>/dev/null || true
xattr -dr com.apple.quarantine "$TARGET/AI Native Studio.app" 2>/dev/null || true
echo ""
echo "✅ 已安装到：$TARGET/AI Native Studio.app"
echo "配置 Key：~/Library/Application Support/AI Native Studio/.env（首次启动自动生成）"
echo "打开应用：open \"$TARGET/AI Native Studio.app\""
open "$TARGET/AI Native Studio.app" 2>/dev/null || true
read -r -p "按回车退出..." _ || true
