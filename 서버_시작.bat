@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0box\tools\start-local.ps1"
if errorlevel 1 (
    echo.
    echo Server startup failed. Please check the message above.
    pause
    exit /b 1
)
endlocal
