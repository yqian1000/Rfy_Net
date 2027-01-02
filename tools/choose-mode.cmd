@echo off
chcp 65001 >nul
echo 1. 本机体验（默认）
echo 2. 本机常规
echo 3. 公网测试（同时启动服务端和客户端，数据临时保存）
choice /c 123 /n /t 10 /d 1 /m "请选择启动方式 [1/2/3] "
if errorlevel 4 exit /b 1
if errorlevel 3 exit /b 3
if errorlevel 2 exit /b 2
exit /b 1
