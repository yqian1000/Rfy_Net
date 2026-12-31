@echo off
setlocal
cd /d "%~dp0client" || exit /b 1
title RFY Client
if /i "%~1"=="normal" (
  node web/dev.ts
) else (
  node web/dev.ts --local-demo --desktop --open
)
if errorlevel 1 pause
