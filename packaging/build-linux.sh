#!/usr/bin/env bash
# 构建 Linux 发布包（tar.gz，需系统 Node.js 22+）
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:-1.1}"
OUT="$ROOT/dist"
NAME="AI-Native-Studio-${VERSION}-linux-x64"
STAGE="$OUT/$NAME"

rm -rf "$STAGE"
mkdir -p "$STAGE"
cd "$ROOT"

for item in server.mjs package.json start.sh .env.example src public scripts docs README.md LICENSE CONTRACT.md CONTRACT2.md; do
  if [ -e "$item" ]; then cp -R "$item" "$STAGE/"; fi
done
mkdir -p "$STAGE/packaging"
cp packaging/install-linux.sh "$STAGE/install.sh"
cp packaging/README-PORTABLE.md "$STAGE/README-INSTALL.md" 2>/dev/null || true
chmod +x "$STAGE/start.sh" "$STAGE/install.sh" 2>/dev/null || true

cd "$OUT"
tar -czf "AI-Native-Studio-${VERSION}-linux-x64.tar.gz" "$NAME"
echo "✅ dist/AI-Native-Studio-${VERSION}-linux-x64.tar.gz"
ls -lh "AI-Native-Studio-${VERSION}-linux-x64.tar.gz"
