$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$sourceRoot = Split-Path -Parent $projectRoot
$startScript = Join-Path $projectRoot "start.bat"

if (-not (Test-Path -LiteralPath $startScript)) {
  throw "Start script not found: $startScript"
}

$shell = New-Object -ComObject WScript.Shell
$shortcutPaths = @(
  (Join-Path $projectRoot "空巡城安V3_一键启动.lnk"),
  (Join-Path $sourceRoot "空巡城安V3_一键启动.lnk")
)

foreach ($shortcutPath in $shortcutPaths) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $startScript
  $shortcut.WorkingDirectory = $projectRoot
  $shortcut.Description = "一键启动空巡城安 V3 前后端服务"
  $shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,21"
  $shortcut.Save()
  Write-Host "Shortcut created: $shortcutPath"
}
