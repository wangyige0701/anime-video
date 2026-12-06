# 库加载时机收紧、reset-prefix 与读取边界

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：数据层、CLI、控制器、测试

## 背景

复核上一批（`a94b487` / `25660d6`）时发现几处与设计不符或运行期会出问题的地方：

1. **扫描路径偷偷加载库**：`Series.getAllSeries()` 里调了 `LibraryRoot.loadAll()`，与设计「loadAll 只发生在启动与 `dir` 命令」不符。后果是每次刷新都要重新 `inspectLibrary` 全部库（每根 3 次读文件），门禁异常还会变成请求里的 500。
2. **`library reset-prefix` 缺失**：设计 `08` 6.2 明确「这条必须实现」，报错文案、`docs` 与 `library status` 都在引用它，命令却不存在。复制片库（极常见的备份操作）会让服务直接不可用。
3. **无前缀空库被拒**：设计 `08` 4.3 要求「无前缀且 `series` 为空 → 视为新库，生成前缀」。实现里一律按 `invalid` 拒绝——中断写入留下空文件就再也起不来。
4. **同一次 `loadAll` 生成的前缀没有互相登记**：第二个新库只与调用方传入的旧集合比较，理论上可与前一个撞车。
5. **读取边界只写在文档里**：`assertUserReadablePath()` 没有接进 `ImageController`，`.data` 的读取拒绝实际只靠 `isAllowedDirectory`（结果正确，但与文档描述的两道边界不一致）。
6. **遗留 md5 入口**：`Common.hash()` 已无调用方，设计规定唯一入口是 `data/library/ids.ts`。
7. 季级单图分支（`config.images ?? config.image`）是**不存在于任何历史版本**的兜底，违反「运行时不出现旧字段兼容」。

## 目标与取舍

- **加载时机只有两处**：启动与 `dir add|set|del`。`dir` 命令改完白名单后显式 `loadAll`，并把 `needs-migration` / 前缀冲突降级成指引（白名单已落盘，迁移脚本要靠它工作），不再让「登记成功但暂时不能索引」的场景直接失败退出。扫描路径只调 `LibraryRoot.get()`，未加载直接抛错——宁可让时序问题在开发期暴露，也不在请求里静默补加载。
- **reset-prefix 的纯变换单独成模块**：`server/src/library/reset-prefix.ts` 只接收「已解析的库文件对象 + 新前缀」，返回新文件、idmap 与丢弃计数，有独立单测；CLI 只负责备份、停机检测、写盘与提示。这样 `08` 6.2 的每条改写规则都可测，而不是埋在 200 行 I/O 里。
- **reset-prefix 与迁移脚本的引用处理保持一致**：库外 `mergedIds` / `mergedSeasonOrder` / `hostSeasonId` 一律丢弃并计数；`mergedImageOrder` 换本库前缀，**其它库前缀的键也一并丢弃**（跨库合并已断开，成员图不会再进入池子）。
- **无前缀空库只在「确实没有数据」时放行**：必须 `version` 缺省或等于 2，且 `series` 为空；有系列记录仍拒绝（猜前缀等于换掉整库 id），未来版本同样拒绝（不能被当成空库覆盖）。
- 删除 `Common.hash()` 与季级单图分支：前者已有唯一替代，后者没有真实数据形态；两者都是「多一条规则就多一处分叉」。

## 涉及文件

| 文件                                                      | 改动                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `server/data/library/index.ts`                            | 新库前缀登记进本次集合；无前缀空库→`new`（未来版本仍拒绝）；图序解码拒绝 `..`/空段         |
| `server/data/series.ts`                                   | 扫描不再 `loadAll`，只读已加载实例                                                         |
| `server/data/season.ts`                                   | 去掉不存在的季级单图（`image`/字符串）兼容分支                                             |
| `server/data/common.ts`                                   | 删除废弃的 `hash()`（唯一 md5 入口是 `data/library/ids.ts`）                               |
| `server/controller/ImageController.ts`                    | 读取前先 `assertUserReadablePath()`（`.data` 按「不存在」处理）                            |
| `server/cli/library.ts`                                   | 新增 `reset-prefix`（默认 dry-run，`--apply --yes`，停机检测）；`scope --json` 只输出 JSON |
| `server/cli/directories.ts`                               | 白名单变更后 `loadAll`；`needs-migration` / 前缀冲突降级为指引                             |
| `server/src/library/reset-prefix.ts`                      | 新增：纯变换（id 重算、引用改写、idmap）                                                   |
| `server/test/library/{gate,reset-prefix}.test.ts`         | 门禁 3 例 + 纯变换 4 例                                                                    |
| `server/test/video.test.ts`                               | 用例模拟「先加载再扫描」时序；+1 例「库文件无绝对路径且 id 一致」不变量                    |
| `tsconfig.json`                                           | `include` 加 `scripts`，让一次性脚本也进类型检查                                           |
| `server/AGENTS.md`、`docs/modules/server/library-file.md` | 加载时机、门禁表、reset-prefix 用法                                                        |

## 行为变化与兼容性

- **运行期不再自动加载新根目录**：`dir add/set/del` 会加载；直接改白名单文件、或绕过 CLI 的调用方必须自己保证 `loadAll`（文档已写明）。正常情况下没有行为差异。
- `dir add` 遇到旧格式库或前缀冲突时退出码为 0 并打印指引（此前旧格式已是 0，前缀冲突会 1）；白名单均已落盘。
- `library reset-prefix` 会改写库文件并断开跨库合并关系，属于破坏性操作；默认 dry-run，写入要求 `--apply --yes` 且服务已停。
- 无前缀空库现在能自愈（生成前缀）；有数据的残缺文件仍拒绝加载。
- 全量测试基线从 931 提升到 942 例。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 均通过。
- `pnpm exec vitest run`：105 文件 / 942 例通过。
- `reset-prefix` 临时库演练：复制一份同前缀库 → `library status` 显示冲突 → `reset-prefix` dry-run 打印新旧前缀与计数 → `--apply --yes` 后两库前缀不同、id 重算、图序键换前缀、`idmap.json` 生成、`library scope --verify` 通过。
- 实际启动临时服务（`SERVER_PORT=49999` + 临时数据目录）：`GET /data/series` 返回 `seasonEntries` 与派生 `path`；`PUT /series/:id/images/order`、`PUT /series/:id/images/set`、季 `profile` / `entry` / `images` 均按预期返回；`GET /image/<...>/.data/library.json` 返回 404。

## 未覆盖（后续批次）

- `library reset-prefix` 没有 `--data-dir` 参数（安装版需借 `ANIME_VIDEO_DATA_DIR`）。
- 设计 `P6` 里的「确认令牌、限流、审计」依赖新建/上传接口，随 P7/P8 一起做。
- `web` 侧图片/季资料 UI、季详情页、首页按季视图等（P3/P4/P5）尚未开始。

## 关联文档

- `docs/modules/server/library-file.md`
- `docs/modules/server/library-migration.md`
- `server/AGENTS.md`「库文件、前缀与 ID」
