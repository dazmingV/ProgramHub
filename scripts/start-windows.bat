@echo off
chcp 65001 >nul
setlocal

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%.."

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js 24。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo 首次启动：正在安装本地依赖...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist "apps\local-hub\dist\server\index.js" (
  echo 正在构建本地服务与前端页面...
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if "%PROGRAM_HUB_PORT%"=="" set "PROGRAM_HUB_PORT=4310"
start "" "http://127.0.0.1:%PROGRAM_HUB_PORT%"
call npm run start
if errorlevel 1 pause
endlocal
