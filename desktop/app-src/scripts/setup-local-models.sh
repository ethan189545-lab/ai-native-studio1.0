#!/usr/bin/env bash
# AI Native Studio v1.3 · 一键配置 5 个本地模型（Linux / macOS · Ollama）
set -euo pipefail

MODELS=("gemma3:1b" "deepseek-r1:1.5b" "qwen2.5:3b" "qwen2.5-coder:3b" "llama3.2:3b")

echo "============================================================"
echo "  AI Native Studio · 本地模型安装（5 个 Ollama 模型）"
echo "============================================================"
echo "  DeepSeek 槽位 → deepseek-r1:1.5b"
echo "  ChatGPT  槽位 → qwen2.5:3b"
echo "  Claude   槽位 → qwen2.5-coder:3b"
echo "  Gemini   槽位 → gemma3:1b"
echo "  Grok     槽位 → llama3.2:3b"
echo ""

if ! command -v ollama >/dev/null 2>&1; then
  echo "未找到 Ollama。请先安装：https://ollama.com/download"
  echo "  macOS:  brew install ollama  或下载 .dmg"
  echo "  Linux:  curl -fsSL https://ollama.com/install.sh | sh"
  exit 1
fi

if ! curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  echo "启动 Ollama 服务..."
  (ollama serve >/tmp/ollama-serve.log 2>&1 &) || true
  for i in $(seq 1 30); do
    sleep 0.5
    if curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then break; fi
  done
fi

for m in "${MODELS[@]}"; do
  echo ""
  echo ">>> 拉取 $m ..."
  ollama pull "$m"
done

echo ""
echo "=== 已安装的本地模型 ==="
ollama list
echo ""
echo "✅ 完成！重启 AI Native Studio（或刷新模型页）即可。"
echo "   默认 MODEL_PROFILE=auto：检测到 5 个本地模型时自动切换本地；=cloud 可切回云端。"
echo "   详细说明：docs/local-models.md"
