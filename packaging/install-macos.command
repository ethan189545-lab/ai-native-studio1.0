#!/bin/bash
# AI Native Studio · macOS 安装脚本（双击运行或 bash install-macos.command）
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
TARGET="$HOME/Applications/AI Native Studio"

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 Node.js。请先安装 Node.js 22+：https://nodejs.org/"
  echo "（推荐用 Homebrew：brew install node）"
  read -r -p "按回车退出..." _ || true
  exit 1
fi
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 22 ]; then
  echo "错误：需要 Node.js 22+，当前 $(node -v)"
  read -r -p "按回车退出..." _ || true
  exit 1
fi

echo "安装到: $TARGET"
mkdir -p "$TARGET"
for item in server.mjs package.json start.sh start-macos.command .env.example src public scripts docs packaging README.md LICENSE CONTRACT.md CONTRACT2.md; do
  if [ -e "$SRC/$item" ]; then cp -R "$SRC/$item" "$TARGET/"; fi
done
chmod +x "$TARGET/start.sh" "$TARGET/start-macos.command" 2>/dev/null || true

if [ ! -f "$TARGET/.env" ] && [ -f "$TARGET/.env.example" ]; then
  cp "$TARGET/.env.example" "$TARGET/.env"
  echo "已生成 .env，请编辑填入 API Key：$TARGET/.env"
fi

echo ""
echo "✅ 安装完成"
echo "启动方式一：双击 $TARGET/start-macos.command"
echo "启动方式二：在终端运行 bash \"$TARGET/start.sh\""
echo "首次打开如被 Gatekeeper 拦截：右键 → 打开"
echo ""
read -r -p "按回车退出..." _ || true
