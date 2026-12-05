@echo off
setlocal
chcp 65001 >nul

rem Dev mode uses http + 3020/3021 so it neither takes the release ports
rem (https + 47824/47823) nor requires a certificate. Keep values if already set.
if not defined SERVER_PROTOCOL set "SERVER_PROTOCOL=http"
if not defined SERVER_PORT set "SERVER_PORT=3020"
if not defined WEB_PROTOCOL set "WEB_PROTOCOL=http"
if not defined WEB_PORT set "WEB_PORT=3021"

rem Discovery binds UDP 47825, which belongs to the release runtime. A dev server
rem holding it makes the packaged app fail on startup ("port already in use"), so
rem dev keeps it off. Set DISCOVERY_ENABLED=true when testing discovery itself.
if not defined DISCOVERY_ENABLED set "DISCOVERY_ENABLED=false"

if /i "%~1"=="cli" (
	call node "%~dp0server\cli-launcher.mjs" %*
) else (
	call pnpm --dir "%~dp0." --filter server run %*
)

set "exitCode=%errorlevel%"
endlocal & exit /b %exitCode%
