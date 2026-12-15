# 本地存储：表结构、引擎与重置

> 结论型文档。变更过程见 `docs/changes/web/`。

## 目标

播放器偏好、最近观看、播放进度和首页筛选都持久化在本机。实现不再直接调用 `localStorage`，而是：

1. 用一份统一的表结构描述数据（可生成 SQLite DDL）；
2. 由抽象 `StorageEngine` 提供异步表读写；
3. 壳内优先用原生 SQLite，浏览器里走 IndexedDB，不可用时回退 localStorage；
4. `setStorageDatabase()` 保留给测试与将来的 Electron 注入。

## 目录

```text
web/src/storage/
├── index.ts          # 数据库入口、引擎选择与回退
├── schema.ts         # 表结构定义（settings/series/season/episode/collect/history/bangumi_search）
├── schema-parser.ts  # 校验、主键/索引解析、SQLite DDL 生成
├── engine.ts         # StorageEngine 抽象类
├── database.ts       # StorageDatabase + StorageTable（缓存与合并写入）
├── reset.ts          # 一次性清除旧版浏览器存储键
└── engines/
    ├── native-sqlite.ts   # 壳内优先（走 window.__APP_NATIVE__）
    ├── indexed-db.ts
    └── local-storage.ts
```

## 表结构

| 表               | 主键                          | 字段                                                               | 说明                                  |
| ---------------- | ----------------------------- | ------------------------------------------------------------------ | ------------------------------------- |
| `settings`       | 设置键                        | `value`                                                            | persistent，容量淘汰不删              |
| `series_state`   | `seriesId`                    | `seriesId`、`lastSeasonId`、`lastEpisodeId`                        | 详情页恢复位置                        |
| `season_state`   | `seriesId:seasonId`           | `seriesId`、`seasonId`、`subtitleTrack`                            | 季级字幕选择                          |
| `episode_state`  | `seriesId:seasonId:episodeId` | `seriesId`、`seasonId`、`episodeId`、`currentTime`                 | 集进度                                |
| `collect_state`  | `seriesId`                    | `seriesId`、`position`                                             | persistent，收藏顺序                  |
| `history_state`  | `seriesId`                    | `seriesId`、`viewedAt`                                             | 最近一次浏览                          |
| `bangumi_search` | `kind:id`                     | `kind`、`scopeId`、`searchPages`、`memberKeywords`、`customKeywords`、`matchHint`、`alignHint` | persistent，Bangumi 检索偏好 |

## Bangumi 检索偏好表

`bangumi_search` 存 Bangumi 同步面板的检索参数，主键是 `kind:id`（`series:<id>` / `season:<id>`）：**系列页与季页各一行**，同一个系列下的季不会读写系列那一行。季级的 `memberKeywords` 固定空数组（季级检索接口不接受该参数）。`matchHint` 是匹配步骤（第 1 步）的补充说明，`alignHint` 是对齐步骤（第 3 步）的补充说明，两步各存各的，不共用一列。表标记 `persistent`，容量淘汰时保留。

引擎自动维护 `updatedAt`（写入时间），只用于 localStorage 容量淘汰，不是过期时间。

**落盘前统一纯数据化**：`StorageTable` 在交给引擎之前会 `JSON.parse(JSON.stringify(row))`（`toPersistableRow()`）。调用方经常直接把响应式数据递进来（`ref([]).value`、`reactive()` 都是 Proxy），而 IndexedDB 的结构化克隆遇到 Proxy 会抛 `DataCloneError`；这个异常被写入队列当作「稍后重试」吞掉，表现就是**写接口返回成功、刷新后数据消失**（首页筛选与排序状态曾因此完全无法持久化）。schema 里的列全是 JSON 类型，localStorage 引擎本来就 JSON 序列化，在这一处统一既安全又让两个引擎行为一致。序列化失败（循环引用）时退回原始行，让该引擎自己报错，不静默丢掉整批写入。`schema-parser.ts` 生成的 SQL 会为主键、索引列和 `updatedAt` 建表/建索引，原生 SQLite 可直接执行。

## 引擎选择与回退

1. `window.__APP_NATIVE__` 提供了 `dbExec` / `dbQuery` 时，先用 `NativeSqliteStorageEngine`（建表用
   `schema-parser` 生成的 DDL）；
2. 原生打开失败（桥版本不匹配、磁盘满、权限）**不阻塞启动**，继续往下走浏览器方案，否则壳内会白屏；
3. `IndexedDbStorageEngine.isSupported()` 为真时尝试打开 IndexedDB；
4. 打开失败（隐私模式、被阻塞、浏览器不支持）则关闭连接，改用 `LocalStorageStorageEngine`；
5. 全部不可用时，表缓存仍可在内存工作，只是不持久化。

原生 SQLite 的三个约束：写语句用 `INSERT OR REPLACE` 而不是 UPSERT（Android 内置 SQLite 在 API 30 以下低于
3.24），所以每次都写全列；批量写入合并在一次跨桥调用里由壳开事务，逐条跨桥会把 JS 线程拖住；新增列不生效于老表——`CREATE TABLE IF NOT EXISTS` 不会给已有表补列，`NativeSqliteStorageEngine.open()` 建表后会逐表读 `PRAGMA table_info` 比对 schema，缺的列用 `schema-parser` 的 `buildAddColumnSql()`（`ALTER TABLE ... ADD COLUMN`，非空列带空值默认值）补上，只加不删改。新增列不需要升 `schema.version`（IndexedDB 对象仓库不校验列，旧行缺字段按未设置处理）。

`setStorageDatabase()` 用于测试或框架注入（例如原生 SQLite），必须在业务首次读写前调用。数据库实例与表缓存一一对应，不能中途替换引擎。

## 表门面与写入

- `StorageTable` 首次访问时把整表载入内存，后续读取命中缓存；写入按 schema 的 `flushDelay` 合并：settings 100ms、series/season 200ms、episode 500ms。
- `set`/`setMany`/`delete` 返回的 Promise 在写入引擎后 resolve；失败返回 false 并把行重新标记为待写，不抛异常。
- 高频进度写入不会每帧序列化；切换集时同一张表的缓存已经包含最新值，读取不会读到旧值。
- 退出/切源不会主动 flush 未到期的写入；最多丢失一个 `flushDelay` 窗口内的进度（与旧实现一致）。

## localStorage 容量策略

localStorage 有同源配额限制，因此只有该引擎做容量管理：

- 不设置任何过期时间；
- 每次写入后统计所有受管表键的字符数，超过 `maxChars`（默认 400 万字符）时按最久未更新淘汰；
- `persistent: true` 的表（`settings`、`collect_state`、`bangumi_search`）永不淘汰；
- 写入触发配额异常时先淘汰其它表的旧行再重试一次，仍失败则交给表门面重试；
- 淘汰后按 85% 目标水位，避免在阈值附近反复触发。

IndexedDB 交给浏览器配额管理，不做主动淘汰。

## 旧版数据

旧方案使用 `videoInfo` 嵌套树 + 若干全局 `{ v, t, __persist }` 信封，数据没有保留价值。`reset.ts` 在数据库首次创建时执行一次重置：

1. 删除旧键（`videoInfo`、`volume`、`autoPlay`、`subtitleTrack`、`lastSeriesId`、`lastSeasonId`、`lastEpisodeId`、`indexFilter`）；
2. 写入标记 `anime-video:storage:reset`，后续启动不再扫描；
3. 不读取、不迁移、不转换旧格式。

主题键 `theme` 不属于旧数据，必须保留（首帧同步读取）。用户偏好与进度会从默认值重新开始，这是设计内的重置行为。

## 后续扩展

- Electron / 安卓：在框架层实现 `StorageEngine`（SQLite），复用 `schema-parser` 的 DDL，通过 `setStorageDatabase()` 注入。
- 若后续需要按索引查询（例如按 `seriesId` 清理），可在引擎上增加 `findByIndex`；当前表门面一次性载入整表，暂不需要。
- 主题仍使用同步 `localStorage`，因为首帧必须确定配色；不要把它接入异步存储。
