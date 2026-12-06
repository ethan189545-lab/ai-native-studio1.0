# AI Native Studio · Windows 桌面版安装脚本（无需 EXE，兼容受限环境）
# 用法：双击「安装桌面版.cmd」，或 powershell -File install-desktop.ps1
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'AI Native Studio'),
  [switch]$NoShortcut,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
if (-not (Test-Path (Join-Path $src 'AI Native Studio.exe'))) {
  Write-Host '[ERROR] 未找到 AI Native Studio.exe，请在解压后的完整目录中运行。' -ForegroundColor Red
  exit 1
}

Write-Host '=============================================='
Write-Host '  AI Native Studio - 桌面版安装'
Write-Host '=============================================='
Write-Host "安装目录: $InstallDir"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
robocopy $src $InstallDir /E /XD data .git /XF *.log /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Host "[ERROR] 文件复制失败（robocopy $LASTEXITCODE）" -ForegroundColor Red; exit 1 }

$appExe = Join-Path $InstallDir 'AI Native Studio.exe'
$appData = Join-Path $env:APPDATA 'AI Native Studio'
New-Item -ItemType Directory -Force -Path $appData | Out-Null
$envFile = Join-Path $appData '.env'
if (-not (Test-Path $envFile)) {
  $example = Join-Path $InstallDir '.env.example'
  if (Test-Path $example) {
    Copy-Item $example $envFile
    Write-Host "[提示] 已生成配置：$envFile（填入 API Key 后重启 App）" -ForegroundColor Yellow
  }
}

if (-not $NoShortcut) {
  try {
    $ws = New-Object -ComObject WScript.Shell
    $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
    $targets = @(
      (Join-Path $startMenu 'AI Native Studio.lnk'),
      (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AI Native Studio.lnk')
    )
    foreach ($lnk in $targets) {
      $sc = $ws.CreateShortcut($lnk)
      $sc.TargetPath = $appExe
      $sc.WorkingDirectory = $InstallDir
      $sc.Description = 'AI Native Studio'
      $sc.IconLocation = "$appExe,0"
      $sc.Save()
    }
    Write-Host '[OK] 已创建桌面与开始菜单快捷方式'
  } catch {
    Write-Host "[WARN] 快捷方式创建失败：$($_.Exception.Message)" -ForegroundColor Yellow
  }
}

$uninstallCmd = Join-Path $InstallDir 'Uninstall AI Native Studio.cmd'
$uninstallContent = @"
@echo off
echo Uninstalling AI Native Studio...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -Name 'AI Native Studio' -ErrorAction SilentlyContinue | Stop-Process -Force"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\AI Native Studio.lnk" 2>nul
del "%USERPROFILE%\Desktop\AI Native Studio.lnk" 2>nul
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio" /f 2>nul
powershell -NoProfile -Command "Start-Sleep -Seconds 1; Remove-Item -LiteralPath '$InstallDir' -Recurse -Force"
"@
Set-Content -LiteralPath $uninstallCmd -Value $uninstallContent -Encoding ASCII

try {
  $regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio'
  New-Item -Path $regPath -Force | Out-Null
  Set-ItemProperty -Path $regPath -Name DisplayName -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name DisplayVersion -Value '1.0.0'
  Set-ItemProperty -Path $regPath -Name Publisher -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name InstallLocation -Value $InstallDir
  Set-ItemProperty -Path $regPath -Name UninstallString -Value ('cmd.exe /c ""' + $uninstallCmd + '""')
  New-ItemProperty -Path $regPath -Name NoModify -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $regPath -Name NoRepair -Value 1 -PropertyType DWord -Force | Out-Null
} catch {
  Write-Host "[WARN] 卸载注册表写入失败：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host ''
Write-Host '[完成] 安装成功' -ForegroundColor Green
Write-Host "启动：$appExe"
Write-Host "配置：$envFile"
if (-not $NoLaunch) { Start-Process -FilePath $appExe -WorkingDirectory $InstallDir }
