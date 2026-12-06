# 仅构建 Windows 桌面客户端（Electron 手动注入），供 Setup.exe / 便携包使用
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$appSrc = Join-Path $PSScriptRoot 'app-src'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'

Write-Host '[1/4] 准备应用源码'
if (Test-Path $appSrc) { Remove-Item $appSrc -Recurse -Force }
New-Item -ItemType Directory -Force -Path $appSrc | Out-Null
foreach ($item in @('server.mjs', 'src', 'public', 'scripts', '.env.example', 'LICENSE', 'README.md')) {
  $source = Join-Path $root $item
  if (Test-Path $source) { Copy-Item $source -Destination $appSrc -Recurse -Force }
}
Copy-Item (Join-Path $PSScriptRoot 'main.cjs') (Join-Path $appSrc 'main.cjs') -Force
Copy-Item (Join-Path $PSScriptRoot 'app-package.json') (Join-Path $appSrc 'package.json') -Force

Write-Host '[2/4] 复制 Electron 模板'
$winSrc = Join-Path $dist 'electron-win32-x64'
if (-not (Test-Path (Join-Path $winSrc 'electron.exe'))) { throw '缺少 Electron 模板，请先运行 desktop\build-desktop.ps1（或手动解压 electron-win32-x64.zip）' }
$winOut = Join-Path $dist 'desktop-win\AI Native Studio-win32-x64'
if (Test-Path $winOut) { Remove-Item $winOut -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $winOut -Parent) | Out-Null
robocopy $winSrc $winOut /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Electron 复制失败（robocopy $LASTEXITCODE）" }
Rename-Item (Join-Path $winOut 'electron.exe') 'AI Native Studio.exe'
Remove-Item (Join-Path $winOut 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
$appDest = Join-Path $winOut 'resources\app'
New-Item -ItemType Directory -Force -Path $appDest | Out-Null
robocopy $appSrc $appDest /E /NFL /NDL /NJH /NJS /NP | Out-Null

Write-Host '[3/4] 生成 payload zip'
$payload = Join-Path $dist 'AI-Native-Studio-1.0.0-Desktop-win-x64.zip'
if (Test-Path $payload) { Remove-Item $payload -Force }
Push-Location $winOut
try { & $sevenZip a -tzip $payload * -mx=5 | Out-Null } finally { Pop-Location }

Write-Host '[4/4] 打包 Setup.exe 与免 EXE 便携包'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-desktop-exe.ps1')
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-windows-client.ps1')
Write-Host 'DONE' -ForegroundColor Green
