#!/usr/bin/env bash
# AI Native Studio · Linux 桌面版安装脚本（无需 root）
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
Comment=AI Native 公司运转台
Exec=$TARGET/ai-native-studio.sh
Path=$TARGET
Terminal=false
Categories=Development;Utility;
EOF

echo ""
echo "✅ 安装完成：$TARGET"
echo "启动：$TARGET/ai-native-studio.sh"
echo "或从应用菜单打开「AI Native Studio」"
echo "首次启动会自动生成配置：~/.config/AI Native Studio/.env（填入 API Key 后重启应用）"
