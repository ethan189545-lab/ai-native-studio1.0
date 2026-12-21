# AI Native Studio · Windows setup bootstrap (runs under PowerShell, launched by Setup.exe)
$ErrorActionPreference = 'Stop'
$exe = $env:ANS_SETUP_EXE
if (-not $exe -or -not (Test-Path $exe)) { throw 'Setup.exe path missing' }

$installDir = if ($env:ANS_INSTALL_DIR) { $env:ANS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'AI Native Studio' }
$work = Join-Path $env:LOCALAPPDATA 'AI Native Studio Setup'
Write-Host '=============================================='
Write-Host '  AI Native Studio - Desktop App Installer'
Write-Host '=============================================='
Write-Host "Install dir: $installDir"

New-Item -ItemType Directory -Force -Path $work | Out-Null
$zip = Join-Path $work 'payload.zip'
Write-Host 'Extracting payload...'
$bytes = [System.IO.File]::ReadAllBytes($exe)
$asm = [Reflection.Assembly]::Load($bytes)
$stream = $asm.GetManifestResourceStream('app.zip')
if (-not $stream) { throw 'Installer payload missing' }
$fs = [System.IO.File]::Create($zip)
try { $stream.CopyTo($fs) } finally { $fs.Close(); $stream.Close() }

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Expand-Archive -LiteralPath $zip -DestinationPath $installDir -Force

$appExe = Join-Path $installDir 'AI Native Studio.exe'
if (-not (Test-Path $appExe)) { throw "App executable missing: $appExe" }

# 本地模型安装脚本（复制到安装目录 scripts\，方便用户直接运行）
$bundleScripts = Join-Path $installDir 'resources\app\scripts'
$stageScripts = Join-Path $installDir 'scripts'
if (Test-Path $bundleScripts) {
  New-Item -ItemType Directory -Force -Path $stageScripts | Out-Null
  foreach ($f in @('setup-local-models.ps1', 'setup-local-models.sh', 'local-models.json', 'assemble-ollama-models.mjs')) {
    $src = Join-Path $bundleScripts $f
    if (Test-Path $src) { Copy-Item $src -Destination $stageScripts -Force }
  }
}

Write-Host 'Preparing config directory...'
$appData = Join-Path $env:APPDATA 'AI Native Studio'
New-Item -ItemType Directory -Force -Path $appData | Out-Null
$envFile = Join-Path $appData '.env'
$example = Join-Path $installDir '.env.example'
if (-not (Test-Path $envFile) -and (Test-Path $example)) { Copy-Item $example $envFile }

Write-Host 'Creating shortcuts...'
try {
  $ws = New-Object -ComObject WScript.Shell
  $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI Native Studio.lnk'
  $desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'AI Native Studio.lnk'
  foreach ($lnk in @($startMenu, $desktop)) {
    $sc = $ws.CreateShortcut($lnk)
    $sc.TargetPath = $appExe
    $sc.WorkingDirectory = $installDir
    $sc.Description = 'AI Native Studio'
    $sc.IconLocation = "$appExe,0"
    $sc.Save()
  }
} catch {
  Write-Host "WARN: shortcut creation failed: $($_.Exception.Message)"
}

$uninstallCmd = Join-Path $installDir 'Uninstall AI Native Studio.cmd'
$uninstallContent = @"
@echo off
echo Uninstalling AI Native Studio...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -Name 'AI Native Studio' -ErrorAction SilentlyContinue | Stop-Process -Force"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\AI Native Studio.lnk" 2>nul
del "%USERPROFILE%\Desktop\AI Native Studio.lnk" 2>nul
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio" /f 2>nul
powershell -NoProfile -Command "Start-Sleep -Seconds 1; Remove-Item -LiteralPath '$installDir' -Recurse -Force"
"@
Set-Content -LiteralPath $uninstallCmd -Value $uninstallContent -Encoding ASCII

Write-Host 'Writing uninstall registry entry...'
try {
  $regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio'
  New-Item -Path $regPath -Force | Out-Null
  Set-ItemProperty -Path $regPath -Name DisplayName -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name DisplayVersion -Value '1.4.0'
  Set-ItemProperty -Path $regPath -Name Publisher -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name InstallLocation -Value $installDir
  Set-ItemProperty -Path $regPath -Name UninstallString -Value ('cmd.exe /c ""' + $uninstallCmd + '""')
  New-ItemProperty -Path $regPath -Name NoModify -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $regPath -Name NoRepair -Value 1 -PropertyType DWord -Force | Out-Null
} catch {
  Write-Host "WARN: registry entry failed: $($_.Exception.Message)"
}

Write-Host 'Install complete.'
Write-Host "Config file: $envFile"
if ($env:ANS_SETUP_SILENT -eq '1') {
  Write-Host 'Silent mode: app not launched.'
  exit 0
}
Write-Host 'Launching AI Native Studio...'
Start-Process -FilePath $appExe -WorkingDirectory $installDir
exit 0
