#!/usr/bin/env bash
# AI Native Studio · Linux/macOS 启动脚本（优先使用包内 runtime/node）
set -e
cd "$(dirname "$0")"
export PORT="${PORT:-8787}"

NODE_BIN="node"
if [ -x "./runtime/node" ]; then
  NODE_BIN="./runtime/node"
fi

if [ "$NODE_BIN" = "node" ] && ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 Node.js。请先安装 Node.js 22 或更高版本：https://nodejs.org/"
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 22 ]; then
  echo "错误：需要 Node.js 22+，当前为 $("$NODE_BIN" -v)。"
  exit 1
fi

echo "AI Native Studio 启动中： http://127.0.0.1:${PORT}"
if command -v open >/dev/null 2>&1; then
  (sleep 1 && open "http://127.0.0.1:${PORT}/" >/dev/null 2>&1) &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1 && xdg-open "http://127.0.0.1:${PORT}/" >/dev/null 2>&1) &
fi

exec "$NODE_BIN" server.mjs
