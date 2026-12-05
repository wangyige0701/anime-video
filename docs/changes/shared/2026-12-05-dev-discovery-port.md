# 开发态不再占用发现端口 47825

## 现象

本地用 `pnpm server`（`back.cmd`）启动开发服务时，进程会同时监听 UDP `47825`。这个端口是发布运行时给局域网发现用的，同一台机器上装着安装版时，两端会抢同一个端口。

## 根因

`config.yaml` 的 `discovery.enabled` 默认是 `true`，而 `back.cmd` 只覆盖了 `SERVER_PROTOCOL` / `SERVER_PORT` / `WEB_PROTOCOL` / `WEB_PORT` 四个变量，没有关发现。`server/cli/server.ts` 在 HTTP 监听成功后会按 `DISCOVERY.enabled` 启动 UDP 发现，于是开发态也 bind 到 `47825`。

发现端口被占用时按**启动失败**处理（`server/src/discovery/service.ts` 的 `describeBindError`，不会静默跳过），所以开发服务与安装版同时运行时会互相踢掉：后启动的一方读到 `EADDRINUSE` 后停掉已启动的 HTTP 监听并退出。

## 改法

`back.cmd` 增加一行默认值（外部显式设置时保留）：

```bat
if not defined DISCOVERY_ENABLED set "DISCOVERY_ENABLED=false"
```

- 开发态默认不占 `47825`，与“开发不占正式端口”的既有约定一致；
- 要调试发现本身（手机发现、证书指纹广播）时显式打开：`set DISCOVERY_ENABLED=true` 后 `pnpm server`；
- `config.yaml` 默认值与发布运行时不变，安装版仍然默认开启发现；
- 不自动换端口：发现端口冲突仍是启动失败，避免客户端发现到一个“看起来存在但端口不对”的服务。

同步更新 `AGENTS.md` 与 `docs/configuration.md` 的本地开发端口说明（四个变量变五个）。

## 验证

机器上安装版正在运行（`D:\动画管理服务\runtime\node.exe ... server start`，占用 `47825/udp`）的前提下：

- `back.cmd dev` 启动成功，`/data/series` 返回 200；
- `netstat`：`3020/tcp` 由开发服务监听，`47825/udp` 仍是安装版的 PID，开发进程没有新增 UDP 监听；
- `server/logs/app/2026-12-05/startup.0001.ndjson` 最新一条只有 `port: 3020, protocol: http`，没有 `Discovery is listening`；
- 停掉开发服务后 `3020` 释放，`47825` 不受影响。
