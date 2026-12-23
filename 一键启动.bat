@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  echo.
  echo 无法进入项目目录：%~dp0
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-kxza.ps1"
set "KXZA_EXIT_CODE=%ERRORLEVEL%"

if not "%KXZA_EXIT_CODE%"=="0" (
  echo.
  echo 启动失败（退出码 %KXZA_EXIT_CODE%）。
  echo 请查看上方错误信息；详细信息也已写入 startup-error.log。
  pause
)

endlocal & exit /b %KXZA_EXIT_CODE%
