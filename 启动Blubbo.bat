@echo off
chcp 65001 >nul
title Blubbo
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 没有检测到 Node.js，正在打开下载页面，安装后再双击本文件。
  start https://nodejs.org/
  pause
  exit /b
)
set "NEED_INSTALL="
if not exist node_modules set "NEED_INSTALL=1"
if not exist "node_modules\playwright-core\package.json" set "NEED_INSTALL=1"
if exist node_modules (
  powershell -NoProfile -Command "if ((Get-Item 'package.json').LastWriteTimeUtc -gt (Get-Item 'node_modules').LastWriteTimeUtc) { exit 1 } else { exit 0 }"
  if errorlevel 1 set "NEED_INSTALL=1"
)
if defined NEED_INSTALL (
  echo 正在安装或更新依赖，需要几分钟...
  call npm install
  if errorlevel 1 (
    echo 依赖安装失败，请检查网络后重新运行。
    pause
    exit /b
  )
)
echo 正在启动 Blubbo，浏览器会自动打开。使用期间请不要关闭这个窗口。
start "" cmd /c "timeout /t 4 >nul & start http://127.0.0.1:8795"
call npm start
pause
