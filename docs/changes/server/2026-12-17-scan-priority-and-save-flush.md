# 扫描优先级、交互写盘立即落盘与图集引用批量校验

- 日期：2026-12-17
- 模块：server
- 类型：优化
- 涉及模块：server（数据持久化、扫描队列、图集引用校验、类型检查配置）

## 背景与核验

围绕四项问题复核当前实现并做了实测，只落地确认存在且行为可保持的改动：

1. **`node_modules` 类型错误与单测/类型检查的边界**
   - `npx tsc -p server/tsconfig.json --noEmit` 失败于两处第三方声明文件：
     `@types/express-serve-static-core` 的 `Request.body` 与 `JsonValue` 不兼容，以及
     `thread-stream` 引用了 `worker_threads` 中不存在的 `TransferListItem`；两处都在
     `node_modules` 的 `.d.ts`，与项目源码无关。
   - 保留 `server/tsconfig.json` 原样，不写入 `skipLibCheck`：项目的 `.ts` 文件类型检查与
     编辑器错误提示保持可见、不被配置修改影响。
   - Vitest 单测本身通过 esbuild/Vite 只做转译，不做 TypeScript 类型检查，因此这些
     `node_modules` 声明错误不会阻塞单测；需要单独检查项目源码类型时，只在命令上临时加
     `--skipLibCheck`（`npx tsc -p server/tsconfig.json --noEmit --skipLibCheck`），不修改 tsconfig。

2. **管理写接口的 `waitDataSave()`**
   - 原流程：`markDirty()` 排一个 `dataFileSaveDelay`（默认 500ms）防抖定时器；`Data.save()`
     只注册 waiter 并等待已排期的定时器，不会把写盘提前。因此每个交互写接口的成功响应
     至少多等剩余防抖窗口（实测探针把延迟设为 300ms 时，`save()` 耗时 313ms）。
   - 扫描内部（`Season.getAllSeasons()` / `Episode.scanEpisodes()` 末尾）也调用
     `waitDataSave()`：其目的是让一批扫描产生的配置改动合并为一次整库写盘，逐季立即写盘
     会造成同一库文件反复整份重写。
   - 需要区分的是：交互写接口要「立即落盘并等完成」，扫描循环要「防抖合并写盘」。

3. **图集引用批量校验**
   - `Series.filterImageRefs()` 原先对每条候选引用依次 `await isFileExist()`（`fs.access`），
     再检查扩展名。真实库中有约 504 条图片引用，全量扫描时每系列逐条串行探测。
   - 可以在纯字符串层先完成格式、去重与扩展名校验，再用一次 `readdir(.img)` 批量确认
     存在性，语义上与原「存在且扩展名允许」等价。

4. **自动集扫描与优先级**
   - 当前扫描**不是详情页按需触发**：`/data/series` 的 `getValueForIndex()` 只读系列/季
     摘要字段与图片，不读 `.episodes`；`Series.getAllSeries()` 只等系列和季配置初始化，
     季构造时把集扫描排入 `Episode.queueAutomaticScan()` 的后台队列（全局 4 并发）。
     即「系列数据先交付，集扫描后台慢慢补齐」。
   - 集扫描只做元数据操作：每季一次 `readdir`，每集一次 `fs.stat` + 一次 `realpath`
     （`Episode.initialize()` 的授权复核），**不读取视频文件内容**。以当前真实库规模
     （209 季 / 2310 集）计，约 209 次 `readdir` + 2310 次 `stat` + 2310 次 `realpath`；
     没有「扫描字节数」可压缩，硬件影响来自元数据系统调用次数与 HDD 随机寻道，已由 4 并发限流控制。
   - 原队列是纯 FIFO：详情页请求等待某季 `.episodes` 时，该季可能排在其它上百个季后面。
     可以在读取到未完成扫描时把该季任务提到队首，不影响已开始（属于本轮）或已完成的任务。

## 修改

| 文件 | 改动 | 说明 |
| --- | --- | --- |
| `server/data/data.ts` | 新增 `Data.flush()`；`doSave()` 记录 `activeSaveRevision`，在途写盘期间收到 flush 且版本更新时置 `flushPending`，完成后清掉防抖定时器立即续写一轮。 | `save()` 语义完全不变（等待防抖）；`flush()` 取消防抖立即落盘，并发更新仍按 revision 等待持久化。 |
| `server/data/library/index.ts` | 新增 `LibraryRoot.flush()`（`prepareWrite` + `data.flush()`）；`flushAll()` 改用 `flush()`。 | 退出前落盘不再等防抖窗口，行为仍是写完才 resolve。 |
| `server/data/series.ts` | `waitDataSave({ flush = true })` 默认 `library.flush()`，`flush: false` 时走 `library.save()`；`scanAll()` 每根对账与 `updateSeries()` 末次保存改 `library.flush()`；`filterImageRefs()` 改字符串预过滤 + 单次 `readdir` 批量校验。 | 刷新/上传等调用方返回即已落盘；根扫描对账不额外等 500ms。图集校验结果与顺序不变。 |
| `server/data/season.ts`、`server/data/episode.ts` | `getAllSeasons()` / `scanEpisodes()` 末尾调用 `waitDataSave({ flush: false })`；`waitDataSave(options)` 逐级透传。 | 扫描循环仍用防抖合并写盘，不会逐季 flush。 |
| `server/data/episode.ts` | 等待队列改为记录季与唤醒函数；新增 `Episode.prioritizeAutomaticScan(season)`；`withEpisodeScanSlot(season, task)` 消费提权标记插到队首；跟踪活跃季。 | 正在排队/未入队的季可被提到队首，下一空出名额立即执行；执行中或已结束不重扫、不重复。 |
| `server/data/season.ts` | `episodePromise` 改由 `startEpisodeScan()` 创建并维护 `episodeScanSettled`；`episodes` getter 在扫描未结束时调用 `Episode.prioritizeAutomaticScan(this)`。 | 季详情、集列表、系列详情（经 `season.getValue()`）、单集查找（经 `season.episodes`）等待集结果时都会触发提权。 |
| `server/data/common.ts`、`server/src/settings/store.ts`、`server/src/downloads/store.ts` | 目录白名单写入、设置保存、下载任务新增/更新/删除的 `.save()` 改为 `.flush()`。 | 这些交互管理写接口同样不再等防抖窗口；扫描/下载进度等非本处调用保持原语义。 |
| `server/test/video.test.ts` | 新增并发 `flush()` 落盘测试。 | 覆盖在途写盘 + 更新版本续写路径。 |
| `server/AGENTS.md`、`docs/modules/server/image-library.md` | 同步持久化 flush/save 区分、扫描提权规则与图集批量校验说明；类型检查只建议在检查命令上临时 `--skipLibCheck`，不改 tsconfig。 | — |

## 行为与安全影响

- 响应字段、状态码、DTO、库文件/配置格式未改变；HTTP 路由、鉴权、CSRF、路径授权均未改动。
- 写接口返回前仍等待当前 revision 落盘且继续通过 `<DATA_FILE>.tmp` + `rename` 原子替换；写入失败仍 reject 对应 waiter，不会无限后台重试。区别仅在交互写不再等防抖：突发并发写可能比原先 500ms 合并窗口多写一到几次整库，扫描循环保持原防抖合并行为。
- 图集批量校验：格式/扩展名不合法直接跳过（原实现也会跳过）；`.img` 缺失或不是目录返回空；普通项以目录列表为准，符号链接项仍 `access`（断链无效）；列目录出现权限等异常时回落逐条 `access`；重复项与输出顺序不变。未放宽路径/扩展名校验。
- 集扫描提权只调整等待队列顺序，不增加扫描任务；同一季失效后重扫仍按原有 promise 生命周期，不会因提权重复扫描；显式 `getAllEpisodes()` 仍立即执行、不受队列限流。

## 实测与验证

- 临时探针（已删除）设置 `dataFileSaveDelay = 300ms`：
  - `save()`：313ms 才返回；
  - `flush()`：17ms 返回且文件已包含最新值；
  - 优先级队列：4 个并发占满时普通排队 `s5..s8`，提权 `s7` 后释放一个名额，执行顺序变为 `s1,s2,s3,s4,s7,s5,s6,s8`；未入队前提权的 `a6` 入队即排在 `a5` 前；对执行中/已完成季调用提权未触发重复扫描（调用计数仍为 1）。
- 相关测试：`server/test/video.test.ts`、`library.test.ts`、`library-create.test.ts`、`library-paths.test.ts`、`library-id-map.test.ts`、`test/server/downloads.test.ts`、`download-settings.test.ts`、`upload-slot.test.ts`、`episode-slots.test.ts`、`episode-number-range.test.ts`、`replace-local.test.ts`、`bangumi-merge-scope.test.ts`、`bangumi-season-scope.test.ts`、`image-prune.test.ts` 共 14 文件通过；加上新增测试后 `video.test.ts` 24 用例通过。
- 全量测试：`./node_modules/.bin/vitest run`，166 个文件 1592 个用例全部通过。
- 类型检查：保持 `server/tsconfig.json` 不变；`npx tsc -p server/tsconfig.json --noEmit --skipLibCheck` 与 `npx tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`（与 `build:tsc` 一致）通过。直接运行 `npx tsc -p server/tsconfig.json --noEmit` 仍只报上述两处 `node_modules` 既有声明冲突（无项目源码错误）；Vitest 单测不受影响。
- 构建：`pnpm --filter server run build` 通过。
- `git diff --check -- server docs` 通过。
- 未落地分析项：`waitDataSave` 不改变扫描循环的防抖语义；自动集扫描未改为按需触发（保持列表返回不等待、后台 4 并发补齐，详情等待可提权）；集扫描不读视频内容，无字节级优化必要；若要进一步减少每集 `realpath`，属于安全边界调整，本轮不做。

## 关联文档

- `server/AGENTS.md`「Data JSON 持久化」「Series 扫描与整理」「Season 与 Episode 扫描」「验证要求」
- `docs/modules/server/image-library.md`「扫描只清失效、不新增」
- 前序记录：`docs/changes/server/2026-12-17-startup-and-first-scan-performance.md`、`docs/changes/server/2026-12-17-scan-dedupe-and-io-redundancy.md`
