@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify-local.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
pause
exit /b %EXIT_CODE%
