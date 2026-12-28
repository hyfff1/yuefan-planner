@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在同步本地数据库...
call npm run db:migrate:local
echo.
echo 正在启动「随便吧」本地预览 (http://localhost:5173/) ...
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:5173/"
call npm run dev
pause
