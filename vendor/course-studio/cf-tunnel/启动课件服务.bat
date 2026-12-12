@echo off
chcp 65001 >nul
title 语法课件服务启动器

echo 正在启动本地网站服务...
cd /d "C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat\course-site"
start "course-uvicorn" cmd /k "python -m uvicorn server:app --host 127.0.0.1 --port 8123"

echo 等待网站就绪...
timeout /t 4 /nobreak >nul

echo 正在启动固定隧道...
if not exist "%~dp0secrets\cloudflared-token.txt" (
  echo 缺少隧道 token：把 token 写进 cf-tunnel\secrets\cloudflared-token.txt（该文件已在 .gitignore 里）
  pause
  exit /b 1
)
set /p CFTOKEN=<"%~dp0secrets\cloudflared-token.txt"
start "course-tunnel" cmd /k "cloudflared tunnel --no-autoupdate run --token %CFTOKEN%"

echo.
echo 两个服务已在新窗口启动。固定地址：https://awe.raysun.asia
echo 关闭那两个窗口即停止服务。
timeout /t 6 /nobreak >nul
