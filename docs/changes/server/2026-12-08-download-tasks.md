# P10②：下载任务表与手动刷新（不做后台轮询）

日期：2026-12-08
类型：功能

## 背景

P10 的第二批：把「交给下载器」之后的状态存下来。设计原稿写的是「2s 轮询 + 24h 超时 + 重启恢复」，
**用户明确要求改成手动刷新**——定时器要维护的东西（进程重启、TTL 判死、订阅者计数启停、空转、
与请求的竞态）远多于它带来的便利，而下载本来就是个「下完了自己点一下」的场景。

## 做了什么

**任务表**（`server/src/downloads/store.ts`）

- `downloads.json` 落在应用数据目录，走 `Data` 的延迟写盘；
- 状态机 `created → downloading → completed → placed → done`，外加 `error`；
- `progress` 舍入到两位小数并跳过「无可观察变化」的写入；
- 上限 32 条，满了先清已结束的（`done`/`error`），仍满才 429；
- 对外视图 `toTaskView()` 去掉 `magnet` / `savePath`。

**手动刷新**（`server/src/downloads/refresh.ts`）

- `POST /data/downloads/refresh`：只问 `created` / `downloading` 的任务，一次最多 4 个并发；
- 单任务失败**不改状态**，收集进 `failures`；下载器未配置时整个接口 400；
- 返回 `{ sampled, failures, completed }`，`completed` 让前端提示「可以入库了」。

**提交编排**（`server/src/downloads/create.ts`）

- 从控制器里抽出来以便单测：目标季/集解析（互相印证）、引擎可用性、同 infohash 重复检测（409）、
  磁盘预检、`engine.add` → 建任务；
- `savePath` 一律取季目录并过 `assertWritableDirectory()`。

**控制器**（`server/controller/DownloadController.ts`）

- GET/POST `/downloads`、`POST /downloads/refresh`、`POST /downloads/:taskId/complete`、
  `POST /downloads/:taskId/retry`、`DELETE /downloads/:taskId`；
- 「手动标记完成」是下载器拿不到进度时的出口（用户关了 qB、或换过地址）；
- 取消时先尽力从下载器删任务（`deleteFiles=false`），失败也照删记录，再发一帧
  `{ taskId, state: 'removed' }` 让前端删行。

**事件**（`shared/events.ts`）

- 新增 `download.progress` 并加入 `EVENT_TYPES`；载荷是单任务快照（不是全量列表）。

**回滚**：先前按设计写好的 `downloads/poller.ts`（2s 定时器、24h TTL、批次上限、启动恢复、
关闭清理）整份删除，`cli/server.ts` 的启停挂载一并撤掉。

## 验证

- `test/server/downloads.test.ts`（13 例）：入参 schema（replace 必带 episodeId 等）、任务表
  （倒序、无变化不广播、视图不带磁力）、手动刷新（采样到 completed、失败不改状态、未配置 400、
  已完成不再采样）、提交编排（成功建任务、重复 409、跨季 episodeId 400、未配置 400 且不碰磁盘）。
  下载器用本地假 qB 服务。
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。

## 与设计的差异

设计 4.1 写的「轮询间隔 2s、最多 24h、重启后恢复轮询」全部不做。任务表仍然持久化（重启后记录还在），
但**没有任何后台线程**：进度的唯一来源是用户点刷新。`docs/modules/server/downloads.md` 记录了这条取舍。

## 顺带修复：测试之间抢同一个数据目录

写这一批的用例时暴露了一个长期偶发：`server/test/cli-directories.test.ts` 会随机报
`ENOENT unlink …/library.json.tmp`，或者「排序目录必须完整包含当前所有目录」——原因是
`Common.__path`（目录白名单文件路径）是**静态字段**，在类初始化时按当时的数据目录求值一次；
而多个用例文件都用 `ANIME_VIDEO_DATA_DIR` 想隔离，谁也没真的隔离成，最后全写进服务目录的同一份文件。

两处改动：

- `server/data/common.ts`：`__path` 改为 getter，随 `getDataDirectory()` 走。生产环境变量不会变，
  行为不变；测试里每个文件才真正各写各的。
- `server/test/library-create.test.ts`：设自己的 `ANIME_VIDEO_DATA_DIR`（临时目录），结束时清掉。
  它是「把临时库根写进白名单」的主力，隔离后别的文件读不到它的临时根。

连跑三轮全量：**131 文件 / 1236 例全绿，0 unhandled error**。改之前每两三跑就有一条随机失败。
