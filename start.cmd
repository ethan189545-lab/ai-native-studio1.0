@echo off
rem ============================================================================
rem  AI Native Studio · 双击启动脚本（Windows cmd）
rem
rem  作用：
rem    1) 切换到脚本所在的项目目录（双击运行时当前目录可能是任意位置）
rem    2) 检查 Node.js（>= 22）是否可用
rem    3) 读取 .env 里的 PORT（默认 8787），可选自动打开浏览器
rem    4) 前台运行 node server.mjs；Ctrl+C 或关闭窗口即停止服务
rem
rem  可选环境变量：
rem    ANS_NO_BROWSER=1   不自动打开浏览器
rem    PORT=9000          覆盖 .env 中的端口（与 node server.mjs 行为一致）
rem
rem  编码说明：本文件按中文 Windows 默认编码（GBK/CP936）保存，保证 cmd 双击
rem  解析与中文提示正常；运行 node 前切换到 UTF-8（65001）以正确显示服务端中文日志。
rem ============================================================================
setlocal EnableExtensions
cd /d "%~dp0"
title AI Native Studio · 原生智能工作台

echo.
echo   ============================================================
echo    AI Native Studio · 原生智能工作台
echo    本地运行 · 零 npm 依赖 · 多模型编排
echo   ============================================================
echo.

rem ---------- 1. 检查 Node.js ----------
where node >nul 2>nul
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" (
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
  ) else (
    echo   [错误] 未找到 Node.js。
    echo.
    echo   请先安装 Node.js 22 或更高版本：https://nodejs.org/
    echo   安装后重新双击本脚本即可。
    echo.
    pause
    exit /b 1
  )
)
for /f "tokens=*" %%v in ('node -v 2^>nul') do set "NODE_VERSION=%%v"
if not defined NODE_VERSION (
  echo   [错误] node 命令不可用，请重新安装 Node.js 22+。
  echo.
  pause
  exit /b 1
)
echo   Node.js：%NODE_VERSION%

rem ---------- 2. 读取端口（优先级：环境变量 PORT > .env > 8787） ----------
set "APP_PORT=8787"
if defined PORT set "APP_PORT=%PORT%"
if not defined PORT (
  if exist ".env" (
    for /f "usebackq tokens=1,2 delims==" %%A in (".env") do (
      if /i "%%A"=="PORT" set "APP_PORT=%%B"
    )
  )
)
set "APP_URL=http://127.0.0.1:%APP_PORT%"

rem ---------- 3. 环境提示 ----------
if not exist ".env" (
  echo   [提示] 未找到 .env：模型 Key 未配置，对话/评测等能力将不可用。
  echo          请复制 .env 模板并填入 gateway 的 5 组 Key，详见 README「快速开始」。
)
if not exist "data\collections\kb_collections.json" (
  echo   [提示] 尚未写入演示数据，建议先执行：node scripts/seed.mjs
)
if not exist "server.mjs" (
  echo   [错误] 当前目录缺少 server.mjs，请确认脚本与项目文件在同一个目录。
  echo.
  pause
  exit /b 1
)
echo   数据目录：%cd%\data
echo   本地地址：%APP_URL%
echo   手机访问：与电脑连同一 Wi-Fi，用启动日志里的「局域网」地址打开
echo   停止服务：在本窗口按 Ctrl+C
echo.

rem ---------- 4. 切换 UTF-8 以正确显示服务端中文日志，并自动打开浏览器 ----------
chcp 65001 >nul
if /i not "%ANS_NO_BROWSER%"=="1" (
  echo   3 seconds later, the browser will open ... set ANS_NO_BROWSER=1 to disable.
  start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process '%APP_URL%'"
)

rem ---------- 5. 启动服务 ----------
node server.mjs
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
  echo   Service exited with code %EXIT_CODE%. Common causes:
  echo     - port %APP_PORT% already in use, set PORT to another value
  echo     - Node.js version below 22
  echo     - project files missing ^(src/ or public/^)
) else (
  echo   Service stopped.
)
echo.
pause
endlocal
exit /b %EXIT_CODE%
