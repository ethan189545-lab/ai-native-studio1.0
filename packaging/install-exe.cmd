@echo off
setlocal
set "EXTRACT=%~dp0"
set "WORK=%TEMP%\ans-exe-setup"
if exist "%WORK%" rmdir /s /q "%WORK%"
mkdir "%WORK%" 2>nul

echo Extracting AI Native Studio...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '%EXTRACT%app.zip' -DestinationPath '%WORK%' -Force"
if errorlevel 1 (
  echo Extraction failed.
  pause
  exit /b 1
)

set "APP=%WORK%\AI-Native-Studio-1.0.0-win-x64"
if not exist "%APP%\install.ps1" (
  echo Installer files missing.
  pause
  exit /b 1
)

if defined ANS_INSTALL_DIR (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%APP%\install.ps1" -InstallDir "%ANS_INSTALL_DIR%" -NoShortcut -NoLaunch
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%APP%\install.ps1"
)
exit /b %errorlevel%
