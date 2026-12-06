# AI Native Studio · Windows 安装脚本
# 用法：双击「安装.cmd」，或在 PowerShell 中执行：
#   powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
# 可选参数：-InstallDir "D:\Apps\AI Native Studio" -NoShortcut -NoLaunch
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'AI Native Studio'),
  [switch]$NoShortcut,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot

if (-not (Test-Path (Join-Path $src 'server.mjs'))) {
  Write-Host '[ERROR] 安装包不完整：找不到 server.mjs，请重新解压完整的安装包。' -ForegroundColor Red
  exit 1
}

Write-Host '=============================================='
Write-Host '  AI Native Studio · 原生智能工作台 安装程序'
Write-Host '=============================================='
Write-Host "安装目录: $InstallDir"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# 复制程序文件（排除本机数据与临时文件，保留用户已有 data）
robocopy $src $InstallDir /E /XD data .git /XF *.log /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Host "[ERROR] 文件复制失败（robocopy $LASTEXITCODE）" -ForegroundColor Red; exit 1 }

# 首次安装生成 .env（若不存在）
$envFile = Join-Path $InstallDir '.env'
if (-not (Test-Path $envFile)) {
  $example = Join-Path $InstallDir '.env.example'
  if (Test-Path $example) {
    Copy-Item $example $envFile
    Write-Host '[提示] 已生成 .env，请填入 API Key（或用「配置密钥.cmd」打开）。' -ForegroundColor Yellow
  }
}

# 开始菜单 / 桌面快捷方式
if (-not $NoShortcut) {
  try {
    $ws = New-Object -ComObject WScript.Shell
    $runCmd = Join-Path $InstallDir 'run.cmd'
    $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
    $lnk = $ws.CreateShortcut((Join-Path $startMenu 'AI Native Studio.lnk'))
    $lnk.TargetPath = $runCmd
    $lnk.WorkingDirectory = $InstallDir
    $lnk.Description = 'AI Native Studio · 公司运转台'
    $lnk.Save()

    $desktop = [Environment]::GetFolderPath('Desktop')
    $lnk2 = $ws.CreateShortcut((Join-Path $desktop 'AI Native Studio.lnk'))
    $lnk2.TargetPath = $runCmd
    $lnk2.WorkingDirectory = $InstallDir
    $lnk2.Description = 'AI Native Studio · 公司运转台'
    $lnk2.Save()
    Write-Host '[OK] 已创建开始菜单与桌面快捷方式。'
  } catch {
    Write-Host "[WARN] 创建快捷方式失败（不影响使用）：$($_.Exception.Message)" -ForegroundColor Yellow
  }
}

# 卸载信息（Windows 设置 → 应用 中可见）
try {
  $uninstallCmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $InstallDir 'uninstall.ps1') + '"'
  $regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio'
  New-Item -Path $regPath -Force | Out-Null
  Set-ItemProperty -Path $regPath -Name DisplayName -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name DisplayVersion -Value '1.0.0'
  Set-ItemProperty -Path $regPath -Name Publisher -Value 'AI Native Studio'
  Set-ItemProperty -Path $regPath -Name InstallLocation -Value $InstallDir
  Set-ItemProperty -Path $regPath -Name UninstallString -Value $uninstallCmd
  Set-ItemProperty -Path $regPath -Name NoModify -Value 1 -Type DWord
  Set-ItemProperty -Path $regPath -Name NoRepair -Value 1 -Type DWord
} catch {
  Write-Host "[WARN] 写入卸载信息失败（不影响使用）：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host ''
Write-Host '[完成] 安装成功！' -ForegroundColor Green
Write-Host "程序目录: $InstallDir"
Write-Host '启动方式: 桌面快捷方式，或安装目录下的 run.cmd'
Write-Host '首次使用: 双击「配置密钥.cmd」填写 .env 里的 API Key'
Write-Host ''

if (-not $NoLaunch) {
  Start-Process (Join-Path $InstallDir 'run.cmd')
  Write-Host '正在启动浏览器 http://127.0.0.1:8787 ...'
}

exit 0
