@echo off
setlocal
cd /d "%~dp0.."
where py >nul 2>nul
if not errorlevel 1 (
  start "PDF Editor Server" /min py -3 server.py
  goto open
)
where python >nul 2>nul
if not errorlevel 1 (
  start "PDF Editor Server" /min python server.py
  goto open
)
where node >nul 2>nul
if not errorlevel 1 (
  start "PDF Editor Server" /min node server.mjs
  goto open
)
echo Для запуска установите Python 3 или Node.js.
pause
exit /b 1

:open
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8080"
endlocal
