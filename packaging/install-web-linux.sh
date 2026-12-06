#!/usr/bin/env bash
# AI Native Studio · Linux 网页版安装脚本（内置 Node 运行时，无需安装 Node）
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/ai-native-studio-web"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"

mkdir -p "$TARGET" "$APPS"
for item in server.mjs package.json start.sh .env.example src public scripts docs README.md LICENSE runtime; do
  if [ -e "$SRC/$item" ]; then cp -a "$SRC/$item" "$TARGET/"; fi
done
chmod +x "$TARGET/start.sh" "$TARGET/runtime/node" 2>/dev/null || true

if [ ! -f "$TARGET/.env" ] && [ -f "$TARGET/.env.example" ]; then
  cp "$TARGET/.env.example" "$TARGET/.env"
fi

cat > "$APPS/ai-native-studio-web.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=AI Native Studio (Web)
Comment=AI Native 公司运转台（浏览器模式）
Exec=bash "$TARGET/start.sh"
Path=$TARGET
Terminal=true
Categories=Development;Utility;
EOF

echo ""
echo "✅ 安装完成：$TARGET"
echo "启动：bash \"$TARGET/start.sh\"（自动打开浏览器 http://127.0.0.1:8787）"
echo "配置：$TARGET/.env（填入 OpenAI 兼容网关 Key）"
echo "手机访问：http://<本机局域网IP>:8787"
