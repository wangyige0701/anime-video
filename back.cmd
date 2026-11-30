@echo off
setlocal
chcp 65001 >nul

rem 开发态与发布态隔离：config.yaml 默认 https + 47824，开发固定走 http + 3020，
rem 既不占正式端口，也不需要先签发证书。外部已设置的值一律保留。
if not defined SERVER_PROTOCOL set "SERVER_PROTOCOL=http"
if not defined SERVER_PORT set "SERVER_PORT=3020"
if not defined WEB_PROTOCOL set "WEB_PROTOCOL=http"
if not defined WEB_PORT set "WEB_PORT=3021"

if /i "%~1"=="cli" (
	call node "%~dp0server\cli-launcher.mjs" %*
) else (
	call pnpm --dir "%~dp0." --filter server run %*
)

set "exitCode=%errorlevel%"
endlocal & exit /b %exitCode%
