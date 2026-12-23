param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$startupErrorLog = Join-Path $projectRoot "startup-error.log"

trap {
  $message = $_.Exception.Message
  Write-Host ""
  Write-Host "[ERROR] $message" -ForegroundColor Red
  try {
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $entry = "[$timestamp] $message"
    if ($_.InvocationInfo -and $_.InvocationInfo.PositionMessage) {
      $entry = "$entry`r`n$($_.InvocationInfo.PositionMessage.Trim())"
    }
    Add-Content -LiteralPath $startupErrorLog -Value $entry -Encoding UTF8
    Write-Host "[INFO] Error details were written to: $startupErrorLog" -ForegroundColor Yellow
  } catch {
  }
  exit 1
}

$allowedRoot = Split-Path -Parent $projectRoot
$normalizedAllowedRoot = [System.IO.Path]::GetFullPath($allowedRoot).TrimEnd("\") + "\"
$normalizedProjectRoot = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd("\") + "\"

if (-not $normalizedProjectRoot.StartsWith($normalizedAllowedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Project path is outside the approved source root: $projectRoot"
}

$runtimeDirectory = Join-Path $projectRoot "runtime"
$nodeExe = Join-Path $runtimeDirectory "node.exe"

if (-not (Test-Path -LiteralPath $nodeExe)) {
  $systemNode = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $systemNode) {
    throw "Node runtime not found. Place node.exe in $runtimeDirectory or install Node.js 24+."
  }
  $nodeExe = $systemNode.Source
}

$dataDirectory = Join-Path $projectRoot "data"
$cacheDirectory = Join-Path $projectRoot ".cache"
$tempDirectory = Join-Path $cacheDirectory "temp"
$npmCacheDirectory = Join-Path $cacheDirectory "npm"
$browserProfileDirectory = Join-Path $cacheDirectory "browser-profile"

foreach ($directory in @(
  $dataDirectory,
  (Join-Path $dataDirectory "uploads"),
  (Join-Path $dataDirectory "backups"),
  $cacheDirectory,
  $tempDirectory,
  $npmCacheDirectory,
  $browserProfileDirectory
)) {
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$env:KXZA_HOST = "127.0.0.1"
$env:KXZA_PORT = "4173"
$env:KXZA_DATA_DIR = $dataDirectory
$env:KXZA_DATABASE_FILE = Join-Path $dataDirectory "kxza.db"
$env:NPM_CONFIG_CACHE = $npmCacheDirectory
$env:TEMP = $tempDirectory
$env:TMP = $tempDirectory
$env:XDG_CACHE_HOME = $cacheDirectory

$url = "http://$($env:KXZA_HOST):$($env:KXZA_PORT)"
$citizenUrl = "$url/citizen"
$healthUrl = "$url/api/health"

function Get-KxzaHealth {
  try {
    return Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1 -ErrorAction Stop
  } catch {
    return $null
  }
}

function Test-KxzaHealth($health) {
  return (
    $null -ne $health -and
    $health.code -eq 0 -and
    $health.data.mode -eq "sqlite-database"
  )
}

function Open-KxzaBrowser {
  if ($NoBrowser) {
    return
  }

  $browserCandidates = @()
  if ($env:KXZA_CHROME) {
    $browserCandidates += $env:KXZA_CHROME
  }
  if ($env:ProgramFiles) {
    $browserCandidates += Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"
  }
  if (${env:ProgramFiles(x86)}) {
    $browserCandidates += Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"
  }
  if ($env:LOCALAPPDATA) {
    $browserCandidates += Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"
  }
  if (${env:ProgramFiles(x86)}) {
    $browserCandidates += Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"
  }
  if ($env:ProgramFiles) {
    $browserCandidates += Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"
  }

  $chrome = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($chrome) {
    Start-Process -FilePath $chrome -ArgumentList @(
      "--user-data-dir=`"$browserProfileDirectory`"",
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      $url,
      $citizenUrl
    )
    return
  }

  Write-Warning "Chrome/Edge was not found. Open $url and $citizenUrl in your browser manually."
}

function Stop-StaleProjectServer {
  $connection = Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if (-not $connection) {
    return
  }

  $ownerPid = [int]$connection.OwningProcess
  $processName = ""
  $commandLine = ""
  try {
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerPid" -ErrorAction Stop
    if ($processInfo) {
      $processName = [string]$processInfo.Name
      $commandLine = [string]$processInfo.CommandLine
    }
  } catch {
    $fallbackProcess = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    if ($fallbackProcess) {
      $processName = $fallbackProcess.ProcessName
    }
  }

  if ($processName -match "^node(\.exe)?$" -and $commandLine -match "server\.mjs") {
    Write-Host "[INFO] Stopping old KXZA server process $ownerPid (a previous version may be running)..."
    Stop-Process -Id $ownerPid -Force -ErrorAction Stop
    for ($wait = 0; $wait -lt 30; $wait++) {
      Start-Sleep -Milliseconds 150
      $stillListening = Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1
      if (-not $stillListening) {
        return
      }
    }
    throw "Port 4173 is still in use after stopping the old KXZA server (PID $ownerPid)."
  }

  $ownerLabel = if ($processName) { "$processName, PID $ownerPid" } else { "PID $ownerPid" }
  throw "Port 4173 is occupied by another program ($ownerLabel). Close it and try again."
}

Write-Host ""
Write-Host "Kongxun Chengan V3 one-click launcher"
Write-Host "Project: $projectRoot"
Write-Host "Node:    $nodeExe"
Write-Host "Data:    $dataDirectory"
Write-Host "Cache:   $cacheDirectory"
Write-Host ""

Write-Host "[INFO] Checking port 4173 and restarting the project backend..."
Stop-StaleProjectServer | Out-Null

$serverProcess = Start-Process `
  -FilePath $nodeExe `
  -ArgumentList @("server.mjs") `
  -WorkingDirectory $projectRoot `
  -NoNewWindow `
  -PassThru

$ready = $false
for ($attempt = 0; $attempt -lt 80; $attempt++) {
  Start-Sleep -Milliseconds 250
  if ($serverProcess.HasExited) {
    throw "Backend exited before becoming ready. Exit code: $($serverProcess.ExitCode)"
  }
  $health = Get-KxzaHealth
  if (Test-KxzaHealth $health) {
    $ready = $true
    break
  }
}

if (-not $ready) {
  if (-not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id -Force
  }
  throw "Backend health check timed out. Website was not opened."
}

Write-Host "[OK] Backend is ready."
Open-KxzaBrowser
if ($NoBrowser) {
  Write-Host "[OK] Frontend and backend are ready: $url"
} else {
  Write-Host "[OK] Opening internal workspace: $url"
}
Write-Host "[INFO] Independent citizen URL: $citizenUrl"
Write-Host ""
Write-Host "Keep this window open while using the system."
Write-Host "Press Ctrl+C or close this window to stop the backend."
Write-Host ""

try {
  Wait-Process -Id $serverProcess.Id
} finally {
  if (-not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id -Force
  }
}
