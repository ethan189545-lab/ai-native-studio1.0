# 打包 Windows 桌面客户端：Setup.exe + 免 EXE 的便携安装包
param()
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$winSrc = Join-Path $dist 'desktop-win\AI Native Studio-win32-x64'
if (-not (Test-Path $winSrc)) { throw 'Windows app not built: run desktop\build-desktop.ps1 first' }

# 1) payload（Setup.exe 用）
$payload = Join-Path $dist 'AI-Native-Studio-1.3.0-Desktop-win-x64.zip'
if (-not (Test-Path $payload)) {
  Push-Location $winSrc
  try { & 'C:\Program Files\7-Zip\7z.exe' a -tzip $payload * -mx=5 | Out-Null } finally { Pop-Location }
}

# 2) 便携安装包（免 EXE）
$stageRoot = Join-Path $dist 'windows-client'
$stage = Join-Path $stageRoot 'AI-Native-Studio-1.3.0-win-x64'
if (Test-Path $stageRoot) { Remove-Item $stageRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item (Join-Path $winSrc '*') -Destination $stage -Recurse -Force
foreach ($file in @('install-desktop.ps1', '安装桌面版.cmd', '配置密钥.cmd', 'README-DESKTOP.md')) {
  Copy-Item (Join-Path $PSScriptRoot $file) -Destination $stage -Force
}
# 本地模型一键安装脚本（便携包根目录 scripts\）
$stageScripts = Join-Path $stage 'scripts'
New-Item -ItemType Directory -Force -Path $stageScripts | Out-Null
foreach ($file in @('setup-local-models.ps1', 'setup-local-models.sh', 'local-models.json', 'assemble-ollama-models.mjs')) {
  $src = Join-Path (Join-Path $root 'scripts') $file
  if (Test-Path $src) { Copy-Item $src -Destination $stageScripts -Force }
}
$zip = Join-Path $dist 'AI-Native-Studio-1.3.0-Windows-Client.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }
Push-Location $stageRoot
try { & 'C:\Program Files\7-Zip\7z.exe' a -tzip $zip 'AI-Native-Studio-1.3.0-win-x64' -mx=5 | Out-Null } finally { Pop-Location }

Get-ChildItem $zip, (Join-Path $dist 'AI-Native-Studio-1.3.0-Setup.exe') -ErrorAction SilentlyContinue |
  Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
