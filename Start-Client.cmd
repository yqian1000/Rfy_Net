@echo off
setlocal
cd /d "%~dp0client" || exit /b 1
title RFY Client
if /i "%~1"=="normal" (
  node web/dev.js
) else (
  node web/dev.js --local-demo --desktop --open
)
if errorlevel 1 pause
