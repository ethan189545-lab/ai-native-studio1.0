# Build Electron desktop apps for Windows / Linux / macOS from Windows (manual injection,
# avoids extract-zip incompatibility with Node 26).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-desktop.ps1
param(
  [string]$ElectronVersion = '45.6.1'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$appSrc = Join-Path $PSScriptRoot 'app-src'
$cacheDir = Join-Path $dist 'electron-cache'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'
if (-not (Test-Path $sevenZip)) { throw '7-Zip not found' }
New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null

function Prepare-AppSource {
  Write-Host '[1/6] Prepare app source'
  if (Test-Path $appSrc) { Remove-Item $appSrc -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $appSrc | Out-Null
  foreach ($item in @('server.mjs', 'src', 'public', 'scripts', '.env.example', 'LICENSE', 'README.md')) {
    $source = Join-Path $root $item
    if (Test-Path $source) { Copy-Item $source -Destination $appSrc -Recurse -Force }
  }
  Copy-Item (Join-Path $PSScriptRoot 'main.cjs') (Join-Path $appSrc 'main.cjs') -Force
  Copy-Item (Join-Path $PSScriptRoot 'app-package.json') (Join-Path $appSrc 'package.json') -Force
}

function Get-Electron([string]$platform, [string]$arch) {
  $zipName = "electron-v$ElectronVersion-$platform-$arch.zip"
  $zipPath = Join-Path $cacheDir $zipName
  $extractDir = Join-Path $dist "electron-$platform-$arch"
  if (-not (Test-Path $zipPath) -or (Get-Item $zipPath).Length -lt 50MB) {
    $url = "https://github.com/electron/electron/releases/download/v$ElectronVersion/$zipName"
    Write-Host "  downloading $zipName ..."
    & curl.exe -L --fail --retry 2 --retry-delay 2 -o $zipPath $url
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zipPath)) { throw "download failed: $url" }
  }
  if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
  & $sevenZip x $zipPath "-o$extractDir" -y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "extract failed: $zipPath" }
  return $extractDir
}

function Copy-AppFiles([string]$resourcesDir) {
  $appDir = Join-Path $resourcesDir 'app'
  if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $appDir | Out-Null
  Copy-Item (Join-Path $appSrc '*') -Destination $appDir -Recurse -Force
}

Prepare-AppSource

Write-Host '[2/6] Package Windows app'
$winSrc = Get-Electron 'win32' 'x64'
$winOut = Join-Path $dist 'desktop-win\AI Native Studio-win32-x64'
if (Test-Path $winOut) { Remove-Item $winOut -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $winOut -Parent) | Out-Null
Copy-Item $winSrc -Destination $winOut -Recurse -Force
Rename-Item (Join-Path $winOut 'electron.exe') 'AI Native Studio.exe'
Remove-Item (Join-Path $winOut 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
Copy-AppFiles (Join-Path $winOut 'resources')
Write-Host "  $winOut"

Write-Host '[3/6] Package Linux app'
$linSrc = Get-Electron 'linux' 'x64'
$linOut = Join-Path $dist 'desktop-linux\AI Native Studio-linux-x64'
if (Test-Path $linOut) { Remove-Item $linOut -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $linOut -Parent) | Out-Null
Copy-Item $linSrc -Destination $linOut -Recurse -Force
Rename-Item (Join-Path $linOut 'electron') 'AI Native Studio'
Remove-Item (Join-Path $linOut 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
Copy-AppFiles (Join-Path $linOut 'resources')
Write-Host "  $linOut"

Write-Host '[4/6] Package macOS app'
$macSrc = Get-Electron 'darwin' 'x64'
$macOut = Join-Path $dist 'desktop-mac\AI Native Studio-darwin-x64'
if (Test-Path $macOut) { Remove-Item $macOut -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $macOut -Parent) | Out-Null
Copy-Item $macSrc -Destination $macOut -Recurse -Force
$electronApp = Get-ChildItem $macOut -Directory -Filter '*.app' | Select-Object -First 1
if (-not $electronApp) { throw 'macOS Electron.app not found' }
Rename-Item $electronApp.FullName 'AI Native Studio.app'
$renamedApp = Join-Path $macOut 'AI Native Studio.app'
Remove-Item (Join-Path $renamedApp 'Contents\Resources\default_app.asar') -Force -ErrorAction SilentlyContinue
Copy-AppFiles (Join-Path $renamedApp 'Contents\Resources')
# 仅改显示名，保留可执行文件名 Electron 以匹配 Info.plist
$plist = Join-Path $renamedApp 'Contents\Info.plist'
if (Test-Path $plist) {
  $content = [System.IO.File]::ReadAllText($plist, [System.Text.Encoding]::UTF8)
  $content = $content.Replace('<string>Electron</string>', '<string>AI Native Studio</string>')
  [System.IO.File]::WriteAllText($plist, $content, (New-Object System.Text.UTF8Encoding($false)))
}
Write-Host "  $macOut"

Write-Host '[5/6] Create Windows payload zip'
$winZip = Join-Path $dist 'AI-Native-Studio-1.0.0-Desktop-win-x64.zip'
if (Test-Path $winZip) { Remove-Item $winZip -Force }
Push-Location $winOut
try { & $sevenZip a -tzip $winZip * -mx=7 | Out-Null } finally { Pop-Location }
Write-Host "  $winZip"

Write-Host '[6/6] Done. Linux/macOS tarballs: bash desktop/package-linux-mac.sh'
