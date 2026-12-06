@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\electron\package.json" (
  echo Dependencies are missing. Run npm ci first.
  pause
  exit /b 1
)
call npm run dev
exit /b %errorlevel%
