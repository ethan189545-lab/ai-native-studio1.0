# AI Native Studio · 卸载脚本
# 用法：双击「卸载.cmd」，或 PowerShell 执行：
#   powershell -NoProfile -ExecutionPolicy Bypass -File uninstall.ps1
# 可选参数：-InstallDir "D:\Apps\AI Native Studio" -KeepData
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'AI Native Studio'),
  [switch]$KeepData
)

$ErrorActionPreference = 'SilentlyContinue'

if (-not (Test-Path $InstallDir)) {
  Write-Host "[提示] 未找到安装目录: $InstallDir" -ForegroundColor Yellow
} else {
  # 关闭可能正在运行的服务（仅本目录下的 node 进程）
  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like "*$InstallDir*server.mjs*" }
  foreach ($p in $procs) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "已停止进程 $($p.ProcessId)"
  }
}

# 删除快捷方式
$shortcutPaths = @(
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AI Native Studio.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AI Native Studio.lnk')
)
foreach ($s in $shortcutPaths) { if (Test-Path $s) { Remove-Item $s -Force } }

# 删除卸载信息
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AINativeStudio' -Recurse -Force

if (-not $KeepData -and (Test-Path $InstallDir)) {
  Remove-Item $InstallDir -Recurse -Force
  Write-Host '[OK] 已删除安装目录。' -ForegroundColor Green
} elseif ($KeepData) {
  Write-Host '[OK] 已保留安装目录（含 data 数据）。' -ForegroundColor Green
}

Write-Host '卸载完成。'
Start-Sleep -Seconds 2
