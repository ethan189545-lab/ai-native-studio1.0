# AI Native Studio v1.3 · 一键配置 5 个本地模型（Windows / Ollama）
# 用法（项目根目录或安装包内）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-local-models.ps1
param(
  [switch]$SkipServe
)

$ErrorActionPreference = 'Stop'
$models = @('gemma3:1b', 'deepseek-r1:1.5b', 'qwen2.5:3b', 'qwen2.5-coder:3b', 'llama3.2:3b')

Write-Host '============================================================'
Write-Host '  AI Native Studio · 本地模型安装（5 个 Ollama 模型）'
Write-Host '============================================================'
Write-Host '模型清单：'
Write-Host '  DeepSeek 槽位 → deepseek-r1:1.5b'
Write-Host '  ChatGPT  槽位 → qwen2.5:3b'
Write-Host '  Claude   槽位 → qwen2.5-coder:3b'
Write-Host '  Gemini   槽位 → gemma3:1b'
Write-Host '  Grok     槽位 → llama3.2:3b'
Write-Host ''

$ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $ollama) {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'),
    (Join-Path $env:ProgramFiles 'Ollama\ollama.exe')
  )
  foreach ($c in $candidates) { if (Test-Path $c) { $ollama = $c; break } }
}
if (-not $ollama) {
  Write-Host '[ERROR] 未找到 Ollama。请先安装：https://ollama.com/download' -ForegroundColor Red
  Write-Host '        安装后重新运行本脚本即可。'
  exit 1
}
Write-Host "Ollama: $ollama"

function Test-Ollama {
  try {
    $r = Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3
    return $true
  } catch { return $false }
}

if (-not (Test-Ollama)) {
  if ($SkipServe) {
    Write-Host '[ERROR] Ollama 服务未运行，且指定了 -SkipServe。请先执行 ollama serve。' -ForegroundColor Red
    exit 1
  }
  Write-Host '启动 Ollama 服务...'
  Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden | Out-Null
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Ollama) { break }
  }
  if (-not (Test-Ollama)) { Write-Host '[ERROR] Ollama 服务启动超时' -ForegroundColor Red; exit 1 }
}

foreach ($m in $models) {
  Write-Host ''
  Write-Host ">>> 拉取 $m ..." -ForegroundColor Cyan
  & $ollama pull $m
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] 拉取失败：$m（可重试本脚本，已下载的分片会复用）" -ForegroundColor Red
    exit 1
  }
}

Write-Host ''
Write-Host '=== 已安装的本地模型 ===' -ForegroundColor Green
& $ollama list

Write-Host ''
Write-Host '✅ 完成！重启 AI Native Studio（或刷新模型页）即可：'
Write-Host '   - 主页 5 个模型徽标将显示本地模型健康状态'
Write-Host '   - 模型路由页可看到 5 个本地模型与角色分配'
Write-Host '   - 设置 MODEL_PROFILE=local 可强制本地；=cloud 可切回云端；默认 auto 自动选择'
Write-Host '   - 详细说明：docs/local-models.md'
