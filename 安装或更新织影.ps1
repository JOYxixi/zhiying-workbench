param(
  [string]$InstallDir = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'HuoNiao'),
  [string]$RepositoryUrl = 'https://github.com/JOYxixi/zhiying-workbench',
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
$oldHead = $null
$merged = $false
$needsDependencies = $false
$failed = $false

function Invoke-Git {
  param([string[]]$GitArguments)
  $output = & git @GitArguments
  if ($LASTEXITCODE -ne 0) { throw "Git 执行失败：git $($GitArguments -join ' ')" }
  return (@($output) -join "`n").Trim()
}

function Install-Dependencies {
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDir 'package-lock.json'))) { throw '缺少 package-lock.json，无法安全安装依赖' }
  Write-Host '正在安装锁定版本的依赖…'
  Push-Location -LiteralPath $InstallDir
  try {
    & npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci 安装依赖失败' }
  } finally { Pop-Location }
}

function Get-LocalService {
  $listeners = @(Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)
  if (-not $listeners.Count) { return $null }
  $expected = [IO.Path]::GetFullPath((Join-Path $InstallDir 'data')).TrimEnd('\')
  try {
    $workspace = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/state' -TimeoutSec 3
    $actual = [IO.Path]::GetFullPath([string]$workspace.dataDir).TrimEnd('\')
  } catch { throw '8765 端口已有程序运行，但无法确认属于此织影安装目录；更新已停止' }
  if ($actual -ne $expected) { throw '8765 端口属于另一份工作区；不会停止该程序或覆盖当前安装' }
  return [int]$listeners[0].OwningProcess
}

function Stop-LocalService {
  try { $processId = Get-LocalService }
  catch { if ($NoStart) { return } else { throw } }
  if (-not $processId) { return }
  Write-Host '正在停止当前织影服务以安装更新…'
  Stop-Process -Id $processId -Force
  for ($i = 0; $i -lt 20; $i++) {
    if (-not @(Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue).Count) { return }
    Start-Sleep -Milliseconds 250
  }
  throw '本地服务未能停止，更新已中止'
}

function Start-LocalService {
  if ($NoStart -or -not (Test-Path -LiteralPath (Join-Path $InstallDir 'start.js'))) { return }
  $processId = Get-LocalService
  if ($processId) {
    Start-Process 'http://127.0.0.1:8765/'
    Write-Host '织影已在运行，已打开网页。'
    return
  }
  Write-Host '正在启动织影…'
  Start-Process -FilePath 'node.exe' -ArgumentList 'start.js' -WorkingDirectory $InstallDir -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    try { if (Get-LocalService) { Write-Host '织影已启动：http://127.0.0.1:8765/'; return } } catch { }
  }
  throw '启动后未能连接本地服务，请检查 Node.js 与程序日志'
}

function Install-Shortcut {
  if ($NoStart) { return }
  $launcher = Join-Path $InstallDir '启动织影.bat'
  $icon = Join-Path $InstallDir 'public\icon.ico'
  if (-not (Test-Path -LiteralPath $launcher) -or -not (Test-Path -LiteralPath $icon)) { throw '启动脚本或图标缺失，无法创建桌面快捷方式' }
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop '启动织影.lnk'))
  $shortcut.TargetPath = $launcher
  $shortcut.WorkingDirectory = $InstallDir
  $shortcut.IconLocation = $icon
  $shortcut.Description = '启动并自动更新织影本地工作台'
  $shortcut.Save()
  Write-Host '桌面启动快捷方式已创建或更新。'
}

try {
  Get-Command git -ErrorAction Stop | Out-Null
  Get-Command node -ErrorAction Stop | Out-Null
  Get-Command npm.cmd -ErrorAction Stop | Out-Null
  $nodeVersion = (& node --version).TrimStart('v').Split('.')[0]
  if ([int]$nodeVersion -lt 20) { throw '需要 Node.js 20 或更新版本' }

  if (-not (Test-Path -LiteralPath $InstallDir)) {
    Write-Host "首次安装：从公开 Git 仓库下载到 $InstallDir"
    Invoke-Git -GitArguments @('clone', '--branch', 'main', '--single-branch', $RepositoryUrl, $InstallDir) | Out-Null
    $needsDependencies = $true
  } elseif (-not (Test-Path -LiteralPath (Join-Path $InstallDir '.git'))) {
    throw "目标目录已存在但不是 Git 仓库：$InstallDir"
  }

  $origin = Invoke-Git -GitArguments @('-C', $InstallDir, 'remote', 'get-url', 'origin')
  if ($origin -ne $RepositoryUrl) { throw "仓库来源与预期不符：$origin" }
  $branch = Invoke-Git -GitArguments @('-C', $InstallDir, 'branch', '--show-current')
  if ($branch -ne 'main') { throw "当前分支是 $branch；请先切回 main 再更新" }
  $dirty = Invoke-Git -GitArguments @('-C', $InstallDir, 'status', '--porcelain', '--untracked-files=no')
  if ($dirty) { throw '代码文件有未提交修改；为避免覆盖，已停止更新' }

  $oldHead = Invoke-Git -GitArguments @('-C', $InstallDir, 'rev-parse', 'HEAD')
  $fetchOk = $true
  try {
    Write-Host '正在检查公开仓库更新…'
    Invoke-Git -GitArguments @('-C', $InstallDir, 'fetch', 'origin', 'main') | Out-Null
  } catch {
    Write-Warning "无法连接或认证公开仓库，将使用本机版本：$($_.Exception.Message)"
    $fetchOk = $false
  }

  if ($fetchOk) {
    $newHead = Invoke-Git -GitArguments @('-C', $InstallDir, 'rev-parse', 'FETCH_HEAD')
    if ($newHead -ne $oldHead) {
      & git -C $InstallDir merge-base --is-ancestor $newHead $oldHead
      if ($LASTEXITCODE -eq 0) {
        Write-Host '本机版本比公开仓库更新，继续使用本机版本。'
      } else {
        & git -C $InstallDir merge-base --is-ancestor $oldHead $newHead
        if ($LASTEXITCODE -ne 0) { throw '远程版本不能快进；不会重写本地 Git 历史' }
        Stop-LocalService
        $dataDir = Join-Path $InstallDir 'data'
        if (Test-Path -LiteralPath $dataDir) {
          $backupDir = Join-Path $InstallDir 'backups'
          New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
          $backup = Join-Path $backupDir ("before-update-{0}.zip" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
          $temporaryBackup = "$backup.partial.zip"
          try {
            Compress-Archive -LiteralPath $dataDir -DestinationPath $temporaryBackup -CompressionLevel Optimal
            Move-Item -LiteralPath $temporaryBackup -Destination $backup
          } catch {
            Remove-Item -LiteralPath $temporaryBackup -Force -ErrorAction SilentlyContinue
            throw
          }
          Write-Host "本地资料已备份：$backup"
        }
        $lockDiff = Invoke-Git -GitArguments @('-C', $InstallDir, 'diff', '--name-only', $oldHead, $newHead, '--', 'package-lock.json')
        Invoke-Git -GitArguments @('-C', $InstallDir, 'merge', '--ff-only', $newHead) | Out-Null
        $merged = $true
        $needsDependencies = $needsDependencies -or [bool]$lockDiff
        Write-Host "更新完成：$($newHead.Substring(0, 8))"
      }
    } else { Write-Host '已经是最新版本。' }
  }

  if ($needsDependencies -or -not (Test-Path -LiteralPath (Join-Path $InstallDir 'node_modules'))) {
    Stop-LocalService
    Install-Dependencies
  }
  Install-Shortcut
} catch {
  $failed = $true
  Write-Error "安装或更新失败：$($_.Exception.Message)" -ErrorAction Continue
  if ($merged -and $oldHead) {
    try {
      Invoke-Git -GitArguments @('-C', $InstallDir, 'reset', '--hard', $oldHead) | Out-Null
      Install-Dependencies
      Write-Host "已恢复旧版本：$($oldHead.Substring(0, 8))"
    } catch { Write-Error "自动恢复失败，请使用 Git 旧提交 $oldHead 和 backups 目录恢复：$($_.Exception.Message)" -ErrorAction Continue }
  }
} finally {
  try { Start-LocalService } catch { $failed = $true; Write-Error $_ -ErrorAction Continue }
}

if ($failed) { exit 1 }
