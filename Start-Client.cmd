@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title RFY Client
if /i "%~1"=="phone" goto phone
if /i "%~1"=="normal" goto normal
if /i "%~1"=="demo" goto demo
if not "%~1"=="" exit /b 2
call tools\choose-mode.cmd
if errorlevel 4 exit /b 1
if errorlevel 3 goto phone
if errorlevel 2 goto normal

:demo
cd client || exit /b 1
node web/dev.ts --local-demo --desktop --open
goto done

:normal
cd client || exit /b 1
node web/dev.ts
goto done

:phone
title RFY Public Test
node tools/phone.ts --open

:done
if errorlevel 1 (
  pause
  exit /b 1
)
