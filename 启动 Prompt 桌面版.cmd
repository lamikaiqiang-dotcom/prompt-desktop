@echo off
chcp 65001 >nul
title Prompt 桌面版
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
npm start
if errorlevel 1 (
  echo.
  echo 启动失败，请检查上方错误信息。
  pause
)
