@echo off
setlocal
chcp 65001 >nul

rem 开发态与发布态隔离：前端读取 __APP_CONFIG__ 拼接口地址，必须与 back.cmd 用同一套值，
rem 否则页面会去请求正式端口上的另一个实例。外部已设置的值一律保留。
if not defined SERVER_PROTOCOL set "SERVER_PROTOCOL=http"
if not defined SERVER_PORT set "SERVER_PORT=3020"
if not defined WEB_PROTOCOL set "WEB_PROTOCOL=http"
if not defined WEB_PORT set "WEB_PORT=3021"

call pnpm --dir "%~dp0." --filter web run %*

endlocal
