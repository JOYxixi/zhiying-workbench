@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0安装或更新织影.ps1" -InstallDir "%CD%"
if errorlevel 1 (
  echo Could not update or launch the app. See the error above.
  pause
  exit /b 1
)
