@echo off
chcp 65001 >nul
setlocal
set "INSTALL_PARENT=%~1"
if not defined INSTALL_PARENT (
  echo Choose the parent folder for the HuoNiao installation.
  for /f "usebackq delims=" %%D in (`powershell.exe -NoProfile -STA -Command "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose parent folder for HuoNiao'; $d.SelectedPath = [Environment]::GetFolderPath('Desktop'); $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"`) do set "INSTALL_PARENT=%%D"
)
if not defined INSTALL_PARENT (
  echo No folder selected. Installation cancelled.
  exit /b 1
)
set "APP_DIR=%INSTALL_PARENT%\HuoNiao"
echo Installation folder: %APP_DIR%
set "INSTALLER=%APP_DIR%\安装或更新织影.ps1"
if not exist "%INSTALLER%" (
  where git >nul 2>nul
  if errorlevel 1 (
    echo Git is required to download Zhiying.
    if "%~1"=="" pause
    exit /b 1
  )
  if exist "%APP_DIR%\.git" (
    git -C "%APP_DIR%" pull --ff-only origin main
  ) else (
    if exist "%APP_DIR%" (
      echo Target folder already exists but is not a Git repository: %APP_DIR%
      if "%~1"=="" pause
      exit /b 1
    )
    git clone --branch main --single-branch https://github.com/JOYxixi/zhiying-workbench "%APP_DIR%"
  )
  if errorlevel 1 (
    echo Git clone failed. Check network access to github.com and retry.
    if "%~1"=="" pause
    exit /b 1
  )
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%INSTALLER%" -InstallDir "%APP_DIR%"
if errorlevel 1 (
  echo Install or update failed. See the message above.
  if "%~1"=="" pause
  exit /b 1
)
echo Install or update complete. The app is opening.
if "%~1"=="" pause
