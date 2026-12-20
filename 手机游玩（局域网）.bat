@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 夏日狂想曲+ 网页版 - 手机/局域网
where node >nul 2>nul
if errorlevel 1 (
    echo 没有找到 Node.js。请先安装 Node.js 18 或更新版本，然后再双击本文件。
    echo 下载地址：https://nodejs.org/
    pause
    exit /b 1
)
echo.
echo 正在以“局域网模式”启动。手机需要和这台电脑连接同一个 Wi-Fi。
echo 启动后窗口里会显示形如 http://192.168.x.x:8080/ 的手机访问地址。
echo.
node server.js --lan --open
if errorlevel 1 pause
