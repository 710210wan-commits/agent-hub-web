@echo off
chcp 65001 >nul
title Agent Hub 本地开发一键启动
setlocal

set "ROOT=G:\work\DataCenter\2026\Agent\code"
set "XIAOZHI_COMPOSE=%ROOT%\xiaozhi\xiaozhi_20261105\xiaozhi-offline-deploy"

rem docker / node / pnpm 可能不在继承的 PATH 里，显式补入
set "PATH=%PATH%;C:\Users\Administrator\AppData\Local\Programs\DockerDesktop\resources\bin;C:\Program Files\nodejs;C:\Program Files\nodejs\node_global;C:\Users\Administrator\AppData\Roaming\npm"

echo ============================================
echo  Agent Hub 本地开发环境一键启动
echo  xiaozhi(Docker) -^> DSI(:3001) -^> 前端(:3000)
echo ============================================
echo.

echo [1/3] 启动 xiaozhi 依赖（Docker Compose）...
cd /d "%XIAOZHI_COMPOSE%"
docker compose up -d
if errorlevel 1 (
  echo.
  echo [失败] Docker Compose 启动失败，请确认 Docker Desktop 已运行。
  pause
  exit /b 1
)
echo       xiaozhi 容器已启动（API 经 8081 访问）。
echo.

echo [2/3] 启动 DSI 后端（http://localhost:3001）...
start "DSI 后端 :3001" cmd /k "cd /d %ROOT%\DSI\api && pnpm dev"
echo       已在新窗口启动。
echo.

echo [3/3] 启动统一前端 agent-hub-web（http://localhost:3000）...
start "agent-hub-web 前端 :3000" cmd /k "cd /d %ROOT%\agent-hub-web && pnpm dev"
echo       已在新窗口启动。
echo.

echo ============================================
echo  全部启动完成：
echo    统一前端  http://localhost:3000
echo    DSI 后端  http://localhost:3001
echo    xiaozhi   http://localhost:8081
echo.
echo  默认账号：admin / admin123
echo  关闭对应的命令行窗口即可停止服务。
echo ============================================
pause
