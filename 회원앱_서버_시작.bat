@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0box\tools\start-member.ps1"
if errorlevel 1 (
    echo.
    echo Member app startup failed. Please check the message above.
    pause
    exit /b 1
)
endlocal
