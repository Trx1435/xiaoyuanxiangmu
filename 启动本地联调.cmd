@echo off
setlocal
pushd "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 or newer is required. See the review instructions in the archive.
  pause
  exit /b 1
)
node --env-file-if-exists=.env tools/start-review.mjs
if errorlevel 1 pause
popd
