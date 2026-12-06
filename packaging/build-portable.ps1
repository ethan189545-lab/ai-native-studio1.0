# Build Windows portable installer (bundled Node runtime)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build-portable.ps1
param(
  [string]$Version = '1.0.0',
  [string]$NodeExe = 'C:\Program Files\nodejs\node.exe'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist "AI-Native-Studio-$Version-win-x64"
$zip = Join-Path $dist "AI-Native-Studio-$Version-win-x64.zip"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage, (Join-Path $stage 'runtime') | Out-Null

Write-Host "[1/4] Copy app files -> $stage"
$items = @('server.mjs', 'package.json', 'start.cmd', 'README.md', 'LICENSE', '.env.example', 'CONTRACT.md', 'CONTRACT2.md', 'src', 'public', 'scripts', 'docs')
foreach ($item in $items) {
  $source = Join-Path $root $item
  if (Test-Path $source) {
    Copy-Item $source -Destination $stage -Recurse -Force
  } else {
    Write-Host "  [WARN] missing $item (skipped)" -ForegroundColor Yellow
  }
}
if (-not (Test-Path (Join-Path $stage '.env.example'))) {
  throw '.env.example missing from staging'
}

Write-Host '[2/4] Copy installer files'
Get-ChildItem $PSScriptRoot -File |
  Where-Object { $_.Name -ne 'build-portable.ps1' -and ($_.Extension -in @('.cmd', '.ps1', '.md')) } |
  ForEach-Object { Copy-Item $_.FullName -Destination $stage -Force }

Write-Host '[3/4] Bundle Node runtime'
if (-not (Test-Path $NodeExe)) { throw "Node executable not found: $NodeExe" }
Copy-Item $NodeExe (Join-Path $stage 'runtime\node.exe') -Force
$nodeVersion = & $NodeExe --version
Write-Host "  bundled Node $nodeVersion"

# Normalize PowerShell scripts to UTF-8 with BOM so Windows PowerShell 5.1 shows Chinese correctly
foreach ($name in @('install.ps1', 'uninstall.ps1')) {
  $file = Join-Path $stage $name
  $text = [System.IO.File]::ReadAllText($file, [System.Text.Encoding]::UTF8)
  [System.IO.File]::WriteAllText($file, $text, (New-Object System.Text.UTF8Encoding($true)))
}

Write-Host '[4/4] Create ZIP'
if (Test-Path $zip) { Remove-Item $zip -Force }
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'
if (Test-Path $sevenZip) {
  Push-Location $dist
  try {
    & $sevenZip a -tzip $zip "AI-Native-Studio-$Version-win-x64" -mx=7 | Out-Null
  } finally {
    Pop-Location
  }
} else {
  $files = Get-ChildItem $stage -Force | ForEach-Object { $_.FullName }
  Compress-Archive -Path $files -DestinationPath $zip -CompressionLevel Optimal
}

$sizeMB = [math]::Round((Get-Item $zip).Length / 1MB, 1)
$stageMB = [math]::Round(((Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ''
Write-Host '==============================================' -ForegroundColor Green
Write-Host "DONE: $zip" -ForegroundColor Green
Write-Host "ZIP size: $sizeMB MB (unzipped $stageMB MB)" -ForegroundColor Green
Write-Host 'Distribute: send ZIP -> extract -> double-click install script' -ForegroundColor Green
Write-Host '==============================================' -ForegroundColor Green
