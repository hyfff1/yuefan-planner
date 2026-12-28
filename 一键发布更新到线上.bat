@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [1/3] 运行单元测试...
call npm test
if errorlevel 1 goto :fail
echo.
echo [2/3] 提交本地修改...
git add .
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "chore: update 随便吧"
)
echo.
echo [3/3] 推送到 GitHub（Cloudflare 将在约 40 秒内自动构建并上线）...
git push
if errorlevel 1 goto :fail
echo.
echo 已触发自动发布！公网地址：https://yuefan-planner.dingxi-hk.workers.dev
start https://yuefan-planner.dingxi-hk.workers.dev
pause
exit /b 0
:fail
echo.
echo 发布过程中出现错误，请检查上方提示。
pause
exit /b 1
