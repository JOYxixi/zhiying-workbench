@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is required. Please install Node.js first.
  pause
  exit /b 1
)
node.exe "%~dp0desktop-notifier\launch.cjs"
