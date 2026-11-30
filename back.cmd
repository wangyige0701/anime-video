@echo off
setlocal
chcp 65001 >nul

rem 本地开发默认复用 3020 作为 API 端口，避免与常见的 3000 端口冲突；已设置时尊重外部值。
if not defined SERVER_PORT set "SERVER_PORT=3020"

if /i "%~1"=="cli" (
	call node "%~dp0server\cli-launcher.mjs" %*
) else (
	call pnpm --dir "%~dp0." --filter server run %*
)

set "exitCode=%errorlevel%"
endlocal & exit /b %exitCode%
