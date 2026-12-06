@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PORT=8787"
if exist "runtime\node.exe" (
  set "NODE_EXE=runtime\node.exe"
) else (
  set "NODE_EXE=node"
)
echo Starting AI Native Studio on http://127.0.0.1:%PORT% ...
start "" "http://127.0.0.1:%PORT%/"
"%NODE_EXE%" server.mjs
pause
