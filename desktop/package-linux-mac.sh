#!/usr/bin/env bash
# Package Linux v1.1 and macOS v1.2 desktop tarballs from electron-packager output.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/dist"

echo "[1/2] Linux v1.1"
LINUX_SRC="$(find "$DIST/desktop-linux" -maxdepth 1 -mindepth 1 -type d | head -1)"
if [ -z "$LINUX_SRC" ]; then echo "missing desktop-linux output"; exit 1; fi
NAME="AI-Native-Studio-1.1-linux-x64"
STAGE="$DIST/$NAME"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$LINUX_SRC"/. "$STAGE"/
cp "$ROOT/desktop/install-linux.sh" "$STAGE/install-linux.sh"
cp "$ROOT/desktop/README-DESKTOP.md" "$STAGE/README-DESKTOP.md"
chmod +x "$STAGE/AI Native Studio" "$STAGE/install-linux.sh" 2>/dev/null || true
cd "$DIST"
tar -czf "$NAME.tar.gz" "$NAME"
echo "  -> dist/$NAME.tar.gz"

echo "[2/2] macOS v1.2"
MAC_SRC="$(find "$DIST/desktop-mac" -maxdepth 1 -mindepth 1 -type d | head -1)"
if [ -z "$MAC_SRC" ]; then echo "missing desktop-mac output"; exit 1; fi
NAME2="AI-Native-Studio-1.2-macos"
STAGE2="$DIST/$NAME2"
rm -rf "$STAGE2"
mkdir -p "$STAGE2"
cp -R "$MAC_SRC"/. "$STAGE2"/
cp "$ROOT/desktop/install-macos.command" "$STAGE2/install-macos.command"
cp "$ROOT/desktop/README-DESKTOP.md" "$STAGE2/README-DESKTOP.md"
chmod +x "$STAGE2/install-macos.command" 2>/dev/null || true
chmod -R +x "$STAGE2/AI Native Studio.app/Contents/MacOS" 2>/dev/null || true
cd "$DIST"
tar -czf "$NAME2.tar.gz" "$NAME2"
echo "  -> dist/$NAME2.tar.gz"

ls -lh "$DIST"/AI-Native-Studio-1.1-linux-x64.tar.gz "$DIST"/AI-Native-Studio-1.2-macos.tar.gz
