@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title RFY Server
if /i "%~1"=="phone" goto phone
if /i "%~1"=="normal" goto normal
if /i "%~1"=="demo" goto demo
if not "%~1"=="" exit /b 2
call tools\choose-mode.cmd
if errorlevel 4 exit /b 1
if errorlevel 3 goto phone
if errorlevel 2 goto normal

:demo
cd server || exit /b 1
node src/main.ts --local-demo --desktop
goto done

:normal
cd server || exit /b 1
node --env-file-if-exists=.env src/main.ts
goto done

:phone
title RFY Public Test
node tools/phone.ts

:done
if errorlevel 1 (
  pause
  exit /b 1
)
