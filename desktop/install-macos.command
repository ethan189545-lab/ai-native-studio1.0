#!/bin/bash
# AI Native Studio · macOS 桌面客户端安装（v1.4，双击运行）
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

ARCH="$(uname -m)"
echo "当前 Mac 架构：$ARCH"
if [ "$ARCH" = "arm64" ]; then
  echo "提示：Apple Silicon 请使用 macos-arm64 安装包（若当前是 x64 包，需要 Rosetta 2）"
else
  echo "提示：Intel Mac 请使用 macos-x64 安装包"
fi

rm -rf "$TARGET/AI Native Studio.app"
cp -R "$APP" "$TARGET/"
# 修复可执行权限（主程序、Helper、Framework）
chmod -R +x "$TARGET/AI Native Studio.app/Contents/MacOS" "$TARGET/AI Native Studio.app/Contents/Frameworks" 2>/dev/null || true
# 移除隔离属性，避免 Gatekeeper 直接拦截未签名应用
xattr -dr com.apple.quarantine "$TARGET/AI Native Studio.app" 2>/dev/null || true

echo ""
echo "✅ 已安装到：$TARGET/AI Native Studio.app"
echo ""
echo "📦 本地 5 模型（可选，需先安装 Ollama：https://ollama.com/download）"
echo "   1) 安装 Ollama（brew install --cask ollama 或官网 .dmg）"
echo "   2) bash \"$TARGET/AI Native Studio.app/Contents/Resources/app/scripts/setup-local-models.sh\""
echo "   3) 重启 AI Native Studio（MODEL_PROFILE=auto，检测到 5 个本地模型自动切换）"
echo ""
echo "配置：~/Library/Application Support/AI Native Studio/.env（首次启动自动生成；本地模式无需 Key）"
echo "首次打开若被拦截：右键 App → 打开，或系统设置 → 隐私与安全性 → 仍要打开"
echo "打开应用：open \"$TARGET/AI Native Studio.app\""
open "$TARGET/AI Native Studio.app" 2>/dev/null || true
read -r -p "按回车退出..." _ || true
