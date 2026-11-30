# 存储改为表结构 + 多引擎，旧数据直接重置

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

浏览器本地数据原先散落在多个 localStorage 键里：播放进度是一棵 `videoInfo` 嵌套树，音量、连播、字幕、最近系列各是一个带 `{ v, t, __persist }` 信封的键，并且靠手动设置的 30 天过期时间清理。

这带来三个问题：

1. IndexedDB 需要对象仓库、主键和索引，键值接口无法表达表结构；
2. 嵌套树无法按 series/season/episode 建索引，清理和查询都只能整树读写；
3. 过期时间对所有数据一视同仁，而真正需要容量管理的是有配额限制的 localStorage。

因此改成「表结构 + 抽象引擎」：业务只操作表，引擎实现决定落盘方式；后续 Electron / 安卓在框架层接 SQLite 时复用同一套 schema 与 DDL。

## 目标与取舍

- 抽象类 `StorageEngine` 定义 `open` / `get` / `set` / `setMany` / `delete` / `deleteMany` / `list` / `clear` / `close`，所有引擎继承；实现集中在 `storage/engines/`，不与入口文件同层。
- `schema.ts` 描述 settings / series_state / season_state / episode_state 四张表；`schema-parser.ts` 校验主键、索引并生成 SQLite DDL。localStorage 与 IndexedDB 共用解析结果。
- 默认使用 IndexedDB；不支持或打开失败时回退 localStorage。两者都不可用时表缓存仍可在内存工作。
- 移除手动过期时间。localStorage 引擎按所有受管键的字符数判断容量，超限后按 `updatedAt` 淘汰最久行；settings 表 `persistent`，永不淘汰。
- 旧数据不做兼容：本地数据只含浏览器缓存与个人设置，没有保留价值。首次创建数据库时直接删除旧键，进度与偏好从默认值重新开始。

## 涉及文件

| 文件                                                                                                       | 改动                                    | 原因                              |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------- |
| `web/src/storage/engine.ts`                                                                                | 新增 `StorageEngine` 抽象类             | 统一引擎契约                      |
| `web/src/storage/schema.ts`                                                                                | 新增四张表定义                          | 表结构单一来源                    |
| `web/src/storage/schema-parser.ts`                                                                         | 解析主键/索引并生成 SQLite DDL          | 三种引擎共用结构                  |
| `web/src/storage/database.ts`                                                                              | 新增 `StorageDatabase` / `StorageTable` | 表缓存、合并写入与失败重试        |
| `web/src/storage/engines/indexed-db.ts`                                                                    | 新增 IndexedDB 引擎                     | 默认落盘方案                      |
| `web/src/storage/engines/local-storage.ts`                                                                 | 新增 localStorage 引擎                  | 兜底与容量淘汰                    |
| `web/src/storage/reset.ts`                                                                                 | 新增旧键清理                            | 丢弃旧格式，释放配额              |
| `web/src/storage/index.ts`                                                                                 | 引擎选择、回退、注入入口                | 业务只依赖 `getStorageDatabase()` |
| `web/src/utils/videoInfoStorage.ts`                                                                        | 改为表映射，新增 `setSeriesFields()`    | 去掉嵌套树与 TTL，支持多字段写入  |
| `web/src/player/{preferences,session}.ts`、`web/src/stores/indexFilter.ts`                                 | 适配表接口                              | 偏好、最近观看、首页筛选落表      |
| `test/web/storage-*.test.ts`、`web/test/storage/indexed-db.test.ts`、`test/web/video-info-storage.test.ts` | 新增/重写 20 条用例                     | 解析器、两套引擎、重置、领域映射  |
| `web/package.json` / `pnpm-lock.yaml`                                                                      | 新增 `fake-indexeddb` 开发依赖          | 在 Node 中测试 IndexedDB          |
| `web/AGENTS.md`、`docs/modules/web/storage.md`、`docs/modules/web/player-architecture.md`                  | 同步存储结论                            | 后续维护依据                      |

## 实现要点

- `StorageTable` 首次访问载入整表，写入按 schema 的 `flushDelay` 合并（settings 100ms、series/season 200ms、episode 500ms）；`set` 在引擎写入后 resolve，失败返回 false 并重新排队，不抛异常。
- 批量 `setMany` / `deleteMany` 让批量更新只触发一次表序列化；普通进度写入仍按单行合并。
- localStorage 淘汰按所有受管表键的总字符数计算，目标水位 85%，淘汰只发生在非 persistent 表；配额异常时先释放其它表再重试一次。
- 主键：settings 用设置键；series 用 `seriesId`；season 用 `seriesId:seasonId`；episode 用 `seriesId:seasonId:episodeId`。
- `VideoInfoStorage.get/set/delete` 映射到 settings 表；实例方法映射到三张状态表，字段仍保持 `lastSeasonId`、`lastEpisodeId`、`subtitleTrack`、`currentTime`。
- `resetObsoleteStorage()` 在 `createDefaultDatabase()` 最前面执行，删除 `videoInfo`、`volume`、`autoPlay`、`subtitleTrack`、`lastSeriesId`、`lastSeasonId`、`lastEpisodeId`、`indexFilter`，写入 `anime-video:storage:reset` 标记，后续启动不再扫描；localStorage 不可用时静默返回。
- 最近观看的季与集用 `setSeriesFields()` 一次读改写，避免两次 `setSeries()` 并发读到同一份旧行互相覆盖；`setSeasonId()` 不再写全局键。
- 主题继续走同步 `themeStorage`：首帧配色必须同步确定，不能等 IndexedDB；重置时也不能删除主题键。

## 行为变化

- `VideoInfoStorage` 的静态/实例方法保持可用，播放器、设置页、首页筛选改为各自的表写入点。
- 不再有「30 天后过期」：localStorage 只在容量压力下淘汰最久未写行；IndexedDB 不主动淘汰。
- 升级后旧进度、音量、连播、字幕、首页筛选回到默认值，旧键被删除；主题保留。
- 详情页 `getLastSeasonId()` 现在能从 `series_state.lastSeasonId` 读到真实值，不再依赖 `lastEpisodeId` 兜底推导。
- 未实现的 `sqlite` 引擎由框架层注入，Web 层只依赖抽象类；SQL 语句已由解析器输出。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：60 个测试文件、567 条用例全部通过（解析器 4、localStorage 引擎 4、IndexedDB 2、重置 3、领域映射 6，其余为既有用例）。
- `pnpm --filter web build` 通过。
- 手工验证项（未启动本地服务）：
    1. 首次加载后 DevTools → IndexedDB 可见 `anime-video-storage` 及四张表；
    2. 修改音量/连播/字幕后刷新仍保留；
    3. 播放进度退出详情再进入能恢复；
    4. 清空 IndexedDB 或浏览器不支持时（隐私模式）自动回退 localStorage，功能不报错；
    5. 带旧 `videoInfo` 键打开页面，旧键被删除，偏好回到默认值。

## 已知限制

- `StorageTable` 首次读取整表，历史进度很多时会一次性载入；后续可按索引查询优化。
- IndexedDB 不做容量淘汰，交给浏览器配额；localStorage 的 400 万字符预算按经验值设置，可在引擎构造参数调整。
- SQLite 引擎未在本仓库实现，只提供抽象类与 DDL 接口；原生层需要自行处理 `json` 列的序列化。

## 关联文档

- `docs/modules/web/storage.md`
- `web/AGENTS.md`「本地存储与数据表」
- `docs/modules/web/player-architecture.md`「存储」
