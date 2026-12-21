@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
for %%I in ("%~dp0..\..") do set "HUB_DIR=%%~fI"
if not defined DSI_API_DIR set "DSI_API_DIR=%HUB_DIR%\..\projects_new\api"
for %%I in ("%DSI_API_DIR%") do set "DSI_API_DIR=%%~fI"
echo 先启动 PostgreSQL、PostGIS 和 Redis，确认 API 环境配置、数据库迁移及 pnpm 依赖已就绪。
echo HR 附件功能还需对象存储。需要异步任务时在 API 目录另行运行 pnpm worker。
where pnpm >nul 2>nul || (echo 未找到 pnpm，请检查 PATH。 & exit /b 1)
if not exist "%DSI_API_DIR%\src\agent-index.ts" (
  echo 请设置 DSI_API_DIR 指向 DSI 的 api 目录。
  exit /b 1
)
if not exist "%HUB_DIR%\package.json" exit /b 1
if not defined DSI_AUTH_ADMIN_FILE (
  echo 请设置 DSI_AUTH_ADMIN_FILE 指向仓库外的管理员凭据文件。
  exit /b 1
)
for %%I in ("%DSI_AUTH_ADMIN_FILE%") do set "DSI_AUTH_ADMIN_FILE=%%~fI"
if not exist "%DSI_AUTH_ADMIN_FILE%" exit /b 1
if exist "%DSI_AUTH_ADMIN_FILE%\" exit /b 1
if /i "%~1"=="--check" exit /b 0

set "DSI_KB_ENABLED=false"
set "DSI_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000"
set "DSI_SESSION_COOKIE_SECURE=false"
set "DSI_CONVERSATION_MODE=enabled"
set "API_HOST=127.0.0.1"
set "API_PORT=3001"
start "DSI API :3001" /D "%DSI_API_DIR%" cmd /d /k "pnpm dev"
if errorlevel 1 exit /b 1

set "DSI_AUTH_ADMIN_FILE="
set "NEXT_PUBLIC_CHAT_TRANSPORT=projects-new"
set "NEXT_PUBLIC_AGENT_API_BASE=/agent-api"
set "AGENT_API_ORIGIN=http://127.0.0.1:3001"
set "SKILL_MARKET_DAILY_ORIGIN=http://127.0.0.1:3001"
start "Agent Hub :3000" /D "%HUB_DIR%" cmd /d /k "pnpm dev --hostname 127.0.0.1 --port 3000"
if errorlevel 1 exit /b 1
echo 服务正在启动。请检查 http://127.0.0.1:3001/health 后打开 http://127.0.0.1:3000
