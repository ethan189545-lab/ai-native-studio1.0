# Build single Windows setup .exe for the Electron desktop app.
# The EXE embeds the app payload + a PowerShell bootstrap; the bootstrap performs all
# file writes (required because unsigned EXEs may be blocked from writing files).
param()
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $root 'dist'
$payload = Join-Path $dist 'AI-Native-Studio-1.0.0-Desktop-win-x64.zip'
$exe = Join-Path $dist 'AI-Native-Studio-1.0.0-Setup.exe'
$cs = Join-Path $PSScriptRoot 'setup-launcher2.cs'
$bootstrap = Join-Path $PSScriptRoot 'setup-bootstrap.ps1'
$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $payload)) { throw "Payload not found: $payload (run desktop\build-desktop.ps1 first)" }
if (-not (Test-Path $csc)) { throw "C# compiler not found: $csc" }

Write-Host '[1/2] Compiling desktop setup .exe (embedding app payload + bootstrap)...'
if (Test-Path $exe) { Remove-Item $exe -Force }
& $csc /nologo /target:exe /out:"$exe" /resource:"$payload,app.zip" /resource:"$bootstrap,bootstrap.ps1" "$cs"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) { throw 'csc compilation failed' }

$mb = [math]::Round((Get-Item $exe).Length / 1MB, 1)
Write-Host "[2/2] DONE: $exe ($mb MB)" -ForegroundColor Green
