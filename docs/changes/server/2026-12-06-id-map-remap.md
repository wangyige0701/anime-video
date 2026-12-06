# 库迁移 id 映射接口与前端历史重映射

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：server、web

## 背景

库文件升级后服务端实体 id 全部变化，浏览器里以 id 为主键的本地数据（最近观看、字幕选择、播放进度、收藏、历史）会失联。迁移脚本会产出 `idmap.json`，但运行时不读它：必须有一条只读接口把哈希映射交给前端，前端在启动时做一次原地重映射。

本轮**不写迁移脚本**，只把"映射产出之后的消费链路"打通：接口、重映射工具与启动挂载。这样真库迁移时不会出现"数据迁完了、历史却没了"的空窗。

## 目标与取舍

- **`.data` 的唯一读例外**：`GET /data/library/id-map`。只返回哈希，不含路径/文件名，只读设备拿到也无害；库文件、备份、锁仍然完全不可读写。
- **多库合并**：迁移可能分批执行，接口返回全部已迁移库的并集，`generatedAt` 取最新——只应用一半映射会让另一半历史停在旧 id。
- **主键与业务列一起改**：只改业务列会留下旧主键行；下次写入同名新 id 时会产生重复行。删除旧主键用 `deleteMany`，写新行用 `setMany`。
- **先删后写**：如果映射里同时存在 A→B、B→C，先写后删会把刚写入的 B 删掉。新 id 是 md5，实际不会与旧 id 相撞，但顺序仍按安全的一侧写。
- **幂等靠 `idMapAppliedAt`**：映射 `generatedAt` 不比记录新就跳过；成功后写入该记录。
- **失败不阻断**：接口 404 / 网络错误 / 存储异常都静默返回，只影响旧记录能否点开。

## 涉及文件

| 文件                                                                  | 改动           | 原因                         |
| --------------------------------------------------------------------- | -------------- | ---------------------------- |
| `server/src/library/id-map.ts`                                        | 新增           | 合并各库 idmap，损坏文件跳过 |
| `server/controller/LibraryController.ts`                              | 新增           | `GET /data/library/id-map`   |
| `web/src/api/library.ts`                                              | 新增           | 请求映射                     |
| `web/src/utils/idMigration.ts`                                        | 新增           | 表级重映射与幂等标记         |
| `web/src/main.ts`                                                     | 挂载           | 启动后触发一次               |
| `types/videos.d.ts`                                                   | `LibraryIdMap` | 跨端契约                     |
| `server/test/library-id-map.test.ts`、`test/web/id-migration.test.ts` | 新增           | 覆盖合并与表重写             |

## 实现要点

- `readIdMap()` 逐库读 `<库根>/.data/idmap.json`，`Object.assign` 合并三张映射表，`generatedAt` 取字符串最大值；解析失败只跳过该库。
- 前端按固定表映射执行：`series_state`（键 + `seriesId`/`lastSeasonId`/`lastEpisodeId`）、`season_state`（键 + `seriesId`/`seasonId`）、`episode_state`（键 + `seriesId`/`seasonId`/`episodeId`）、`collect_state` 与 `history_state`（键 + `seriesId`）。`position` / `viewedAt` / `currentTime` / `subtitleTrack` 原样带走。
- 只处理"映射里存在的旧 id"：未知 id 原样保留，不能因为一次迁移把其它库的数据改坏。
- `applyPendingIdMap(database)` 先请求映射，404 视为"尚未迁移"。

## 行为变化与兼容性

- 未迁移的库没有 `idmap.json`，接口返回 404，前端每次启动会静默跳过；迁移完成后首次启动自动重映射一次，之后由 `idMapAppliedAt` 短路。
- 重映射发生在首屏挂载之后：进入页面极早读取的列表可能仍是旧 id，刷新一次即可；不影响正确性，只影响"第一次打开旧历史"的时机。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 通过。
- `pnpm exec vitest run server/test/library-id-map.test.ts test/web/id-migration.test.ts`：7 例通过（并集与最新时间、损坏跳过、五张表重写、幂等、旧映射跳过、未知 id 保留）。
- 全量 `pnpm exec vitest run`：见提交说明。
- 未验证：真实迁移后的浏览器历史（迁移脚本尚未实现，按设计在真库迁移前执行）。

## 关联文档

- `docs/modules/server/library-file.md`「id 映射」
- `server/AGENTS.md`「数据接口边界」
