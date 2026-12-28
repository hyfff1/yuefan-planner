@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [1/4] 运行单元测试...
call npm test
if errorlevel 1 goto :fail
echo.
echo [2/4] 同步远端 D1 数据库迁移...
call npm run db:migrate:remote
if errorlevel 1 goto :fail
echo.
echo [3/4] 构建生产版本...
call npm run build
if errorlevel 1 goto :fail
echo.
echo [4/4] 发布到 Cloudflare Workers...
call npx wrangler deploy
if errorlevel 1 goto :fail
echo.
echo 发布成功！公网地址：https://yuefan.dingxi-hk.workers.dev
pause
exit /b 0
:fail
echo.
echo 发布过程中出现错误，请检查上方提示。
pause
exit /b 1
