# 构建 Linux x64 + macOS（Intel x64 / Apple Silicon arm64）Electron 桌面客户端（v1.4）
# 说明：从 Windows 构建；通过 7-Zip 解压 Electron 模板（保留 macOS framework 符号链接），
#       用 Git Bash 的 GNU tar --mode 强制写入可执行位并保留符号链接。
param(
  [string]$Version = '1.4.0',
  [string]$ElectronVersion = '45.6.1'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$appSrc = Join-Path $PSScriptRoot 'app-src'
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'
$bash = 'C:\Program Files\Git\bin\bash.exe'
$cache = Join-Path $dist 'electron-cache'
$buildDir = Join-Path $dist 'unix-build'

function To-Posix([string]$p) {
  return '/' + $p.Replace('\', '/').Replace('C:', 'c')
}

function Move-WithRetry([string]$src, [string]$dst) {
  for ($i = 0; $i -lt 10; $i++) {
    try {
      Move-Item -LiteralPath $src -Destination $dst -ErrorAction Stop
      return
    } catch {
      Start-Sleep -Seconds 2
    }
  }
  throw "移动失败（重试 10 次）: $src -> $dst"
}

function Prepare-AppSource {
  Write-Host "[1/5] 准备应用源码"
  if (Test-Path $appSrc) { Remove-Item $appSrc -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $appSrc | Out-Null
  foreach ($item in @('server.mjs', 'src', 'public', 'scripts', '.env.example', 'LICENSE', 'README.md')) {
    $source = Join-Path $root $item
    if (Test-Path $source) { Copy-Item $source -Destination $appSrc -Recurse -Force }
  }
  Copy-Item (Join-Path $PSScriptRoot 'main.cjs') (Join-Path $appSrc 'main.cjs') -Force
  Copy-Item (Join-Path $PSScriptRoot 'app-package.json') (Join-Path $appSrc 'package.json') -Force
}

function Copy-AppFiles([string]$resourcesDir) {
  $appDir = Join-Path $resourcesDir 'app'
  if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $appDir | Out-Null
  robocopy $appSrc $appDir /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "app 文件复制失败（robocopy $LASTEXITCODE）" }
}

function Ensure-Zip([string]$zipName, [string]$url) {
  $zip = Join-Path $cache $zipName
  if (-not (Test-Path $zip) -or (Get-Item $zip).Length -lt 50MB) {
    Write-Host "  下载 $zipName ..."
    & curl.exe -L --fail --retry 5 --retry-delay 3 -C - -o $zip $url
    if ($LASTEXITCODE -ne 0) { throw "下载失败: $url" }
  }
  return $zip
}

function New-BashTar([string]$stageName, [string]$tarName) {
  $buildPosix = To-Posix $buildDir
  $distPosix = To-Posix $dist
  & $bash -lc "cd '$buildPosix' && tar --mode='u+rwx,go+rx,go-w' -czf '$distPosix/$tarName' '$stageName'"
  if ($LASTEXITCODE -ne 0) { throw "tar 打包失败: $tarName" }
  Write-Host "  -> dist/$tarName ($([math]::Round((Get-Item (Join-Path $dist $tarName)).Length/1MB,1)) MB)"
}

New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
Prepare-AppSource

# ---------------- Linux x64 ----------------
Write-Host "[2/5] 构建 Linux x64 桌面客户端"
$linuxZip = Ensure-Zip "electron-v$ElectronVersion-linux-x64.zip" "https://github.com/electron/electron/releases/download/v$ElectronVersion/electron-v$ElectronVersion-linux-x64.zip"
$linuxTpl = Join-Path $dist 'electron-linux-x64'
if (-not (Test-Path (Join-Path $linuxTpl 'electron'))) {
  if (Test-Path $linuxTpl) { Remove-Item $linuxTpl -Recurse -Force }
  & $sevenZip x $linuxZip "-o$linuxTpl" -y | Out-Null
}
$linuxName = "AI-Native-Studio-$Version-linux-x64"
$linuxStage = Join-Path $buildDir $linuxName
if (Test-Path $linuxStage) { Remove-Item $linuxStage -Recurse -Force }
# 直接移动模板目录（同盘 rename，保留所有内容）
Move-WithRetry $linuxTpl $linuxStage
Rename-Item (Join-Path $linuxStage 'electron') 'AI Native Studio'
Remove-Item (Join-Path $linuxStage 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
Copy-AppFiles (Join-Path $linuxStage 'resources')
Copy-Item (Join-Path $PSScriptRoot 'install-linux.sh') (Join-Path $linuxStage 'install-linux.sh') -Force
Copy-Item (Join-Path $PSScriptRoot 'README-DESKTOP.md') (Join-Path $linuxStage 'README-DESKTOP.md') -Force
Write-Host "  stage: $linuxStage"

# ---------------- macOS x64 + arm64 ----------------
$macApp = 'AI Native Studio.app'
foreach ($arch in @('x64', 'arm64')) {
  Write-Host "[3/5] 构建 macOS $arch 桌面客户端"
  $zip = Ensure-Zip "electron-v$ElectronVersion-darwin-$arch.zip" "https://github.com/electron/electron/releases/download/v$ElectronVersion/electron-v$ElectronVersion-darwin-$arch.zip"
  $tpl = Join-Path $dist "electron-darwin-$arch"
  if (-not (Test-Path (Join-Path $tpl 'Electron.app'))) {
    if (Test-Path $tpl) { Remove-Item $tpl -Recurse -Force }
    & $sevenZip x $zip "-o$tpl" -y | Out-Null
  }
  $name = "AI-Native-Studio-$Version-macos-$arch"
  $stage = Join-Path $buildDir $name
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $stage | Out-Null
  Move-WithRetry (Join-Path $tpl 'Electron.app') (Join-Path $stage $macApp)
  $appDir = Join-Path $stage $macApp

  # 主可执行文件重命名（Info.plist 的 CFBundleExecutable 同步）
  Rename-Item (Join-Path $appDir 'Contents\MacOS\Electron') 'AI Native Studio'
  $plist = Join-Path $appDir 'Contents\Info.plist'
  $plistText = [System.IO.File]::ReadAllText($plist, [System.Text.Encoding]::UTF8)
  $plistText = $plistText.Replace('<string>Electron</string>', '<string>AI Native Studio</string>')
  $plistText = $plistText.Replace('<string>com.github.Electron</string>', '<string>com.ainativestudio.app</string>')
  $icns = Join-Path $appDir 'Contents\Resources\electron.icns'
  if (Test-Path $icns) {
    Rename-Item $icns 'AI Native Studio.icns'
    $plistText = $plistText.Replace('<string>electron.icns</string>', '<string>AI Native Studio.icns</string>')
  }
  [System.IO.File]::WriteAllText($plist, $plistText, (New-Object System.Text.UTF8Encoding($false)))

  Remove-Item (Join-Path $appDir 'Contents\Resources\default_app.asar') -Force -ErrorAction SilentlyContinue
  Copy-AppFiles (Join-Path $appDir 'Contents\Resources')
  Copy-Item (Join-Path $PSScriptRoot 'install-macos.command') (Join-Path $stage 'install-macos.command') -Force
  Copy-Item (Join-Path $PSScriptRoot 'README-DESKTOP.md') (Join-Path $stage 'README-DESKTOP.md') -Force
  Write-Host "  stage: $stage"
}

# ---------------- tar.gz ----------------
Write-Host "[4/5] 打包 tar.gz（tar --mode 强制可执行位，保留符号链接）"
New-BashTar "AI-Native-Studio-$Version-linux-x64" "AI-Native-Studio-$Version-linux-x64.tar.gz"
New-BashTar "AI-Native-Studio-$Version-macos-x64" "AI-Native-Studio-$Version-macos-x64.tar.gz"
New-BashTar "AI-Native-Studio-$Version-macos-arm64" "AI-Native-Studio-$Version-macos-arm64.tar.gz"

Write-Host "[5/5] 完成"
Get-ChildItem $dist -File | Where-Object { $_.Name -match "AI-Native-Studio-$Version-(linux-x64|macos-x64|macos-arm64)\.tar\.gz$" } |
  Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
