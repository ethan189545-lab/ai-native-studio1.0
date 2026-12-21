#!/usr/bin/env bash
# AI Native Studio · Linux 桌面客户端安装脚本（v1.4，无需 root）
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/ai-native-studio-app"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"

mkdir -p "$TARGET" "$APPS_DIR"
# 复制打包好的 Electron 应用（排除安装脚本自身）
for item in "$SRC"/*; do
  base="$(basename "$item")"
  case "$base" in
    install-linux.sh|README-INSTALL.md) continue ;;
  esac
  cp -R "$item" "$TARGET/"
done

# 本地模型脚本（从 App 资源复制到安装目录 scripts/）
if [ -d "$SRC/resources/app/scripts" ]; then
  mkdir -p "$TARGET/scripts"
  for f in setup-local-models.sh setup-local-models.ps1 local-models.json assemble-ollama-models.mjs; do
    [ -f "$SRC/resources/app/scripts/$f" ] && cp -f "$SRC/resources/app/scripts/$f" "$TARGET/scripts/"
  done
  chmod +x "$TARGET/scripts/setup-local-models.sh" 2>/dev/null || true
fi

# 应用图标
if [ -f "$TARGET/resources/app/public/icons/icon.svg" ]; then
  cp -f "$TARGET/resources/app/public/icons/icon.svg" "$TARGET/ai-native-studio.svg"
fi

# 启动器（部分发行版需要 --no-sandbox）
cat > "$TARGET/ai-native-studio.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")"
exec "./AI Native Studio" --no-sandbox "\$@"
EOF
chmod +x "$TARGET/ai-native-studio.sh" "$TARGET/AI Native Studio" 2>/dev/null || true

cat > "$APPS_DIR/ai-native-studio.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=AI Native Studio
Comment=AI Native 公司运转台（本地 5 模型 + 云端双模式）
Exec=$TARGET/ai-native-studio.sh
Path=$TARGET
Icon=$TARGET/ai-native-studio.svg
Terminal=false
Categories=Development;Utility;
EOF

echo ""
echo "✅ 安装完成：$TARGET"
echo "启动：$TARGET/ai-native-studio.sh"
echo "或从应用菜单打开「AI Native Studio」"
echo ""
echo "📦 本地 5 模型（可选，需先安装 Ollama：https://ollama.com/download）"
echo "   1) curl -fsSL https://ollama.com/install.sh | sh"
echo "   2) bash \"$TARGET/scripts/setup-local-models.sh\""
echo "   3) 重启 AI Native Studio（MODEL_PROFILE=auto，检测到 5 个本地模型自动切换）"
echo ""
echo "配置：~/.config/AI Native Studio/.env（首次启动自动生成；本地模式无需 Key）"
echo "数据：~/.config/AI Native Studio/data"
