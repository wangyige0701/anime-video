# 日志按钮指向 server/logs：日志根目录改由 CLI 给绝对路径

- 日期：2026-12-08
- 模块：desktop
- 类型：修复
- 涉及模块：desktop（面板「打开日志」、CLI 配置契约）、server（`config --json` 输出）

## 背景

面板点「打开日志」没有到达真正的日志位置。日志实际写在**安装目录/server/logs/**（接口服务
`app/`、网页服务 `web/`），按钮却按 `应用目录/logs/<component>` 找：

- `logging.directory` 是相对**服务进程工作目录**的值，而服务由 manager 以
  `getServerRoot()`（`server/cli/manager/paths.ts`）为 cwd 拉起，也就是 `应用目录/server`；
- 桌面端此前把它拼在 `application_root()`（EXE 所在目录）上，正好差一级 `server`；
- 结果目录不存在 → 面板提示「还没有日志」；旧版本还会先 `create_dir_all`，于是资源管理器
  停在 `应用目录/logs/app` 这种**空目录**上——看起来就是「位置不对」。

`docs/changes/desktop/2026-12-03-panel-endpoint-and-logs.md` 里写的「相对路径拼到
`application_root()`，与服务进程的 `process.cwd()` 对齐」这句判断是错的，本记录为更正。

## 目标与取舍

- 路径规则只保留**一份**：由 CLI（`server/cli.ts`）在 `config --json` 里附带
  `runtime.serverRoot` / `runtime.logRoot`，桌面端直接用。桌面端不再复制「相对谁解析」这条知识。
- 桌面端保留一个按 `server_root()` 解析的退路，只在 `runtime` 段缺失时启用（升级过程中
  桌面端与 CLI 版本可能不一致），保证不会因为多一个字段就加载失败。
- 不把桌面端自己的 `logs/desktop.log` 挪进服务日志目录：那是崩溃排查用的独立文件，
  与业务日志的保留策略（按天、按大小轮转）不同，混在一起反而难找。

## 涉及文件

| 文件                   | 改动                                                                                                                                  | 原因                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `server/cli.ts`        | `printConfig --json` 追加 `runtime: { serverRoot, logRoot }`（`resolveRuntimePaths()`，绝对路径）                                     | 路径规则单一来源                |
| `desktop/src/cli.rs`   | `ConfigResponse.runtime` 可选字段；`load_runtime_config` 优先用它；`resolve_log_root` 相对 `server_root()` 解析；新增 `server_root()` | 修正基准目录                    |
| `desktop/src/panel.rs` | 「还没有日志」提示带上完整路径                                                                                                        | 失败时能一眼看出是位置算错了    |
| `server/cli.md`        | 说明 `runtime` 段与「不要自己拼」的约定                                                                                               | CLI 契约变了要写文档            |
| `desktop/AGENTS.md`    | 日志根目录取 `runtime.logRoot`；记录差一级 `server` 的坑                                                                              | 防止再次写回 `application_root` |

## 实现要点

- `resolveRuntimePaths()` 用 `isAbsolute()` 区分：`config.yaml` 里写绝对路径时原样返回，
  相对路径才拼 `getServerRoot()`——与服务端 logger 的 `resolve(process.cwd(), LOGGING.directory)`
  完全同源（worker 的 cwd 就是这个目录）。
- `Server::server_root()` = `application_root().join("server")`，与 `config.rs` 读
  `config.yaml` 的既有约定一致（那边早就是 `application_root().join("server").join("config.yaml")`）。
- `log_directory()` 在配置还没读到时退回 `server_root().join("logs")`，同样不再指向应用根。
- 老版本 CLI 的 `config --json` 没有 `runtime`，`#[serde(default)]` + `unwrap_or_else` 兜住；
  新桌面端配老 CLI 时仍按 `server_root()` 解析，结果与新版一致。

## 验证

- `node server/cli-launcher.mjs config --json` 实测输出
  `"runtime":{"serverRoot":"E:\\Projects\\anime-video\\server","logRoot":"E:\\Projects\\anime-video\\server\\logs"}`，
  与磁盘上真实写入位置（`server/logs/app/2026-12-08`）一致。
- `cargo test --offline` 全绿（8 例），新增/改写 3 例：相对路径跟随 `server_root()`、
  `runtime.logRoot` 优先于本地解析、`runtime` 段缺失时退回 `server_root()`；
  `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- **未验证**：安装包上的实际点击效果（需重新打包安装后人工点一次「打开日志」）。
