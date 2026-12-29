@echo off
setlocal
cd /d "%~dp0server" || exit /b 1
title RFY Server
if /i "%~1"=="normal" (
  node --env-file-if-exists=.env src/main.js
) else (
  node src/main.js --local-demo --desktop
)
if errorlevel 1 pause
