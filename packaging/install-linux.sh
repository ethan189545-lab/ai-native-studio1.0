#!/usr/bin/env bash
# AI Native Studio · Linux 安装脚本（无需 root）
# 用法：bash install.sh   （或 chmod +x install.sh && ./install.sh）
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/ai-native-studio"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 Node.js。请安装 Node.js 22+：https://nodejs.org/ （或使用 nvm）"
  exit 1
fi
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 22 ]; then
  echo "错误：需要 Node.js 22+，当前 $(node -v)"
  exit 1
fi

echo "安装到: $TARGET"
mkdir -p "$TARGET"
for item in server.mjs package.json start.sh .env.example src public scripts docs packaging README.md LICENSE CONTRACT.md CONTRACT2.md; do
  if [ -e "$SRC/$item" ]; then
    cp -R "$SRC/$item" "$TARGET/"
  fi
done
chmod +x "$TARGET/start.sh" 2>/dev/null || true

if [ ! -f "$TARGET/.env" ] && [ -f "$TARGET/.env.example" ]; then
  cp "$TARGET/.env.example" "$TARGET/.env"
  echo "已生成 .env，请编辑填入 API Key：$TARGET/.env"
fi

mkdir -p "$APPS_DIR"
cat > "$APPS_DIR/ai-native-studio.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=AI Native Studio
Comment=AI Native 公司运转台
Exec=bash "$TARGET/start.sh"
Path=$TARGET
Terminal=true
Categories=Development;Utility;
EOF

echo ""
echo "✅ 安装完成"
echo "启动：bash \"$TARGET/start.sh\""
echo "或从应用菜单打开「AI Native Studio」"
echo "配置密钥：$TARGET/.env"
echo "手机访问：同一局域网访问 http://<本机IP>:8787"
