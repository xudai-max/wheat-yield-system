@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-local.ps1"
if errorlevel 1 (
  echo.
  echo Setup failed. See messages above.
) else (
  echo.
  echo Setup completed.
)
pause
