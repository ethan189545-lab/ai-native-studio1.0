#!/usr/bin/env bash
# 构建 macOS 发布包（tar.gz，需系统 Node.js 22+）
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:-1.2}"
OUT="$ROOT/dist"
NAME="AI-Native-Studio-${VERSION}-macos"
STAGE="$OUT/$NAME"

rm -rf "$STAGE"
mkdir -p "$STAGE"
cd "$ROOT"

for item in server.mjs package.json start.sh start-macos.command .env.example src public scripts docs README.md LICENSE CONTRACT.md CONTRACT2.md; do
  if [ -e "$item" ]; then cp -R "$item" "$STAGE/"; fi
done
mkdir -p "$STAGE/packaging"
cp packaging/install-macos.command "$STAGE/install-macos.command"
cp packaging/README-PORTABLE.md "$STAGE/README-INSTALL.md" 2>/dev/null || true
chmod +x "$STAGE/start.sh" "$STAGE/start-macos.command" "$STAGE/install-macos.command" 2>/dev/null || true

cd "$OUT"
tar -czf "AI-Native-Studio-${VERSION}-macos.tar.gz" "$NAME"
echo "✅ dist/AI-Native-Studio-${VERSION}-macos.tar.gz"
ls -lh "AI-Native-Studio-${VERSION}-macos.tar.gz"
