@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 夏日狂想曲+ 网页版
where node >nul 2>nul
if errorlevel 1 (
    echo 没有找到 Node.js。请先安装 Node.js 18 或更新版本，然后再双击本文件。
    echo 下载地址：https://nodejs.org/
    pause
    exit /b 1
)
node server.js --open
if errorlevel 1 pause
