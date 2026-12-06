@echo off
chcp 65001 >nul
set "ENV_FILE=%APPDATA%\AI Native Studio\.env"
if not exist "%ENV_FILE%" mkdir "%APPDATA%\AI Native Studio" 2>nul
if not exist "%ENV_FILE%" copy "%~dp0.env.example" "%ENV_FILE%" >nul 2>nul
notepad "%ENV_FILE%"
