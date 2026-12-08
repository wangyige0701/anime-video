# P8b：换源（新文件落位 + 集 id 迁移）

- 日期：2026-12-08
- 模块：server
- 类型：功能
- 涉及模块：server、web

## 背景

设计 `05` 3.2 的「更换片源」：给已有的一集换一个新片源文件。用户确认的语义是**保留新片源的原文件名，集 id 随之变化，绑定迁到新 id**。

不能做成原地覆盖：`episode.id = md5(库前缀 + 系列/季/文件名)`，新片源的文件名不同，id 必然不同。扫描只会「删旧行、插新行」，而浏览器里的播放进度、上次观看、收藏、浏览历史全挂在这个 id 上——不迁移就等于换一次源丢一次进度。

P13 已经交付了客户端重映射（`web/src/utils/idMigration.ts` + `GET /data/library/id-map`），本批补的是服务端写映射与前端立即应用这一段。

## 目标与取舍

| 方案                                                  | 取舍                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------- |
| 原地覆盖旧文件（保 id）                               | 与「保留新片源原名」冲突；覆盖还让「换源失败」变成「原片也没了」 |
| 新文件落位 + 删旧文件                                 | 用户可能只是换个更清晰的版本、还想留旧片源；删除不可逆           |
| **新文件落位 + 旧文件进 `.trash` + 写 idmap**（当前） | 三步都可审计、可回退；代价是多一个点目录，且用户要自己清理       |
| 复用上传接口另开一个「换源」端点                      | 会话、分片、校验、限流全都一样，多一套端点只是多一处漂移         |

会话入口选择在**创建会话时带 `replaceEpisodeId`**：前端仍是同一个 `UploadVideoDialog`，续传、分片、错误处理都不需要第二套实现，只有 `complete` 分叉。

错误响应仍走纯文本原因（`ApiError`），不套 JSON 信封——与「响应状态码与 ctx 辅助方法对齐」那次改动保持同一约定。

## 涉及文件

| 文件                                               | 改动                                                                                                        | 原因                                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `server/src/upload/replace.ts`                     | 新增                                                                                                        | 换源主流程：校验 → 目标名 → rename → 旧文件入回收站 → 扫描 → 搬资料 → 写映射 → 清 HLS |
| `server/src/upload/session.ts`                     | 会话增加 `replaceEpisodeId` / `sourceId`，`.part` 改为 `.replace-<集 id>.part`，新增 `replaceOwners` 占用表 | 同一集并发换源会互相踩 rename                                                         |
| `server/src/upload/complete.ts`                    | 抽出 `validateVideoPart()`；新增集写 `sourceId=upload`；返回类型加 `replace?`                               | 换源与新增共用校验；一个接口两种语义                                                  |
| `server/src/library/id-map.ts`                     | 新增 `appendIdMap()`，抽 `normalize()`；`generatedAt` 严格递增                                              | 换源要追加 old→new，不能覆盖迁移产出的映射                                            |
| `server/src/library/paths.ts`                      | 新增 `TRASH_DIR_NAME` / `trashEpisodesDirOf()`                                                              | 回收目录的位置只该有一处定义                                                          |
| `server/src/hls.ts`                                | 新增 `HlsManage.drop(path)`，`gc()` 与它共用 `destroy()`                                                    | 换源后旧实例还在放旧分片                                                              |
| `server/src/schema/upload.ts`                      | video 会话加 `replaceEpisodeId?` / `sourceId?`                                                              | 入参校验                                                                              |
| `server/controller/UploadController.ts`            | `resolveReplaceTarget()`；`complete` 分叉；日志区分 replaced                                                | 集 id 反查季并交叉校验，防止跨季伪造                                                  |
| `web/src/@types/upload.d.ts`                       | 新增 `ReplaceVideoInfo`，`FinalizeVideoResult.replace?`                                                     | 契约                                                                                  |
| `web/src/components/library/UploadVideoDialog.vue` | 支持换源文案与 `replaceEpisodeId`                                                                           | 同一个对话框两种语义                                                                  |
| `web/src/components/detail/DetailSeason.vue`       | 集卡片「更多」菜单 →「更换片源」                                                                            | 设计里指定的入口                                                                      |
| `web/src/views/[seriesId]/[name].vue`              | `handleReplaced()`：应用 id 映射、关闭正在播的旧集、重取系列                                                | 不在刷新前让进度写到旧 id                                                             |
| `web/src/utils/uploadSessions.ts`                  | 续传键加目标集 id                                                                                           | 同季两集换同一份文件会互相覆盖                                                        |
| `web/src/utils/idMigration.ts`                     | 映射改成顺着链走到底                                                                                        | 同一集换源两次得到 A→B、B→C                                                           |
| `server/test/library-create.test.ts`               | 新增「换源」5 例                                                                                            | 真磁盘、真库、真扫描                                                                  |
| `server/test/library-id-map.test.ts`               | 新增「追加 id 映射」4 例                                                                                    | 追加合并与时间戳单调                                                                  |
| `test/web/id-migration.test.ts`                    | 新增链式映射与环 2 例                                                                                       | 离线两轮的设备不会停在中间 id                                                         |

## 实现要点

### 顺序

1. **校验目标**：`Series.getEpisodeById()` 反查季，要求与 `seasonId` 一致；网络片源与集当前 `sourceId` 相同直接 409。本地上传的 `upload` 不参与「已经是该源」判断，否则同一集永远只能换一次。
2. **校验文件**：与新增共用 `validateVideoPart()`（体积 → 扩展名 → 容器签名）。
3. **目标名**：`fs.readdir` 拿季内所有名字（含旧文件），重名时 `-2`/`-3`。绝不覆盖别的集，也绝不覆盖旧文件。
4. **rename**：`.replace-<集 id>.part` → 新文件名。这一步之前任何失败，磁盘上只有 `.part`。
5. **旧文件进回收站**：`<库根>/.trash/episodes/<yyyyMMddHHmmss>-<原文件名>`。`lstat` 确认是普通文件（符号链接不动），移动失败只记 `upload.replace.partial` 并让旧文件留在原位——为了移走旧文件而让整次换源失败，代价更大。
6. **扫描装配**：`Series.updateSeries()` 删旧行（文件已消失）、插新行（默认值）。
7. **搬旧行资料**：`title` / `kind` / `sourceId` 写到新行；`sort` 用 `updateEpisodeSort(() => episode, 旧 sort)` 搬回旧位置——扫描默认把新集排在末尾，不搬就成了「多了一集」。
8. **写映射**：`appendIdMap()` 追加 `{ old: new }`，`generatedAt` 严格递增（同一毫秒内连续换源，前端也要能判定为更新）。
9. **清 HLS**：`HlsManage.drop(oldPath)` 与 `drop(newPath)`，动态 `import()` 且失败只记日志——原生模块缺失不该让换源失败。

### 并发与残留

- `replaceOwners`（集 id → uploadId）在内存里占位，第二个会话 409。没有这把锁，两个任务的 `.part` 与 rename 会互相踩。
- 进程重启后会话表丢失，`.replace-<集 id>.part` 变成垃圾：创建会话时若没有活会话占用，直接删掉。不清的话新会话第一片会因「偏移不等于文件大小」被 409——这是分片写入「磁盘是唯一事实」的直接后果。

### 前端

- 换源结果里的 `idMapPatch` 只含本次增量，`DetailSeason` 交给详情页 `applyIdMap()` **立即**应用；其它设备下次启动由 `applyPendingIdMap()` 追平。
- 被替换的集如果正在播，先 `VideoBox.close()`：旧文件已经不在原位，继续播只能读到旧缓存。
- 应用映射后重读「最后观看」，被换的正好是那一集时高亮要跟着新 id 走。

## 行为变化与兼容性

- 新增集现在会写 `sourceId = 'upload'`（此前是空串）。空串保留给「来源未知」的历史数据，不影响播放与排序。
- 换源后文件名可能与用户输入不同（重名加后缀），响应里的 `fileName` 是**实际落位名**，前端按它提示。
- `.trash/episodes/` 是点目录，扫描不进入；不提供 HTTP 删除入口，也不自动清理。
- 换源失败时旧文件与旧行保持原样；只有「已 rename 成功」之后的失败才会出现「文件在、库未登记」，由下一次扫描自愈（与新增集同一套语义）。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm --filter web type-check` 通过；`pnpm --filter web build` 通过。
- `server/test/library-create.test.ts` 32 例（新增 5 例换源）通过：落位 + 回收站 + 资料搬迁 + idmap、重名加后缀、并发 409、容器不认 400 且原样保留、`.part` 命名。
- `server/test/library-id-map.test.ts` 7 例（新增 4 例追加）通过：新建、合并不覆盖、坏文件重建、`generatedAt` 严格递增。
- `test/web/id-migration.test.ts` 6 例（新增 2 例）通过：A→B→C 走到 C、环停在当前值。
- 全量 `pnpm exec vitest run` 123 文件 1156 例通过。
- **未验证**：真实片库上的换源（会移动真实文件，按约定不在开发期执行）；前端「更多」菜单的视觉回归（未起浏览器验证，仅通过构建）。

## 关联文档

- `docs/modules/server/upload.md`「换源（`replaceEpisodeId`）」
- `docs/modules/web/upload.md`「换源：为什么要立刻迁移 id」
- `server/AGENTS.md`（上传与换源约定）、`web/AGENTS.md`（换源走同一个对话框）
- 设计 `05` 3.2、`07` P8b、`08` 3.3
