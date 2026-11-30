# 本地开发默认 API 端口改为 3020

- 日期：2026-11-30
- 模块：shared
- 类型：优化
- 涉及模块：shared、web、server

## 背景

本机 3000 端口已被其它程序占用，而仓库根 `pnpm web dev` / `pnpm server dev` 会按 `config.yaml` 默认值启动 API 服务，导致本地开发无法直接使用。

## 目标与取舍

只调整本地启动脚本，不改 `config.yaml` 默认值和发布运行时：发布包、桌面端安装目录、服务管理仍然以 3000 为默认端口，避免把开发者机器的端口偏好带进产物。

选择通过 `front.cmd` / `back.cmd` 注入 `SERVER_PORT=3020`，而不是修改根 `package.json` 脚本：`back.cmd` 同时承载 `cli` 分支，改动集中在一处且 Windows 下不需要额外依赖 `cross-env`。若外部已经设置 `SERVER_PORT`，则保留外部值，允许临时切换。

## 涉及文件

| 文件                    | 改动                                              | 原因                                            |
| ----------------------- | ------------------------------------------------- | ----------------------------------------------- |
| `front.cmd`             | 启动前注入 `SERVER_PORT=3020`                     | Web 开发时 `__APP_CONFIG__` 与 API 地址保持一致 |
| `back.cmd`              | 启动前注入 `SERVER_PORT=3020`，`cli` 分支同样生效 | 服务端开发与本地 CLI 启动使用同一端口           |
| `AGENTS.md`             | 补充脚本端口说明                                  | 避免直接使用 filter 时误以为仍是 3020           |
| `docs/configuration.md` | 新增「本地开发端口」                              | 记录覆盖来源、优先级与生效范围                  |

## 行为变化与兼容性

- 通过 `pnpm web ...` / `pnpm server ...` 本地启动时，API 端口为 3020；Web 静态服务仍为 3001，Vite 仍为 5173。
- `config.yaml` 默认值仍为 3000；构建、发布、桌面端正式运行不受影响。
- 直接使用 `pnpm --filter ...` 不经过脚本，仍读取默认值 3000。

## 验证

- `cmd /c "back.cmd cli config --json"` 输出 `server.port: 3020`、`web.port: 3001`，确认环境变量注入与配置解析一致。
- 未启动任何监听服务，避免占用本机端口。

## 关联文档

- `AGENTS.md`「脚本与过滤器」
- `docs/configuration.md`「本地开发端口」
