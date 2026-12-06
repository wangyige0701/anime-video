# 启动时序：id 映射先于本地历史读取，并补齐 `lastSeriesId`

## 背景

服务端把实体 id 改成「库前缀 + 相对路径」后，浏览器里以旧 id 为主键的历史/收藏/进度需要重映射。启动流程原来是两条独立的异步链：

```ts
void getStorageDatabase().then((database) => applyPendingIdMap(database));
void useLibraryStore().initialize();
```

两者同时读写 `series_state` / `season_state` / `episode_state` / `collect_state` / `history_state`。竞态结果：`useLibraryStore` 可能先把旧 id 读进内存，随后映射改写了磁盘，但 store 不会重新读——迁移后第一次打开页面，「上次浏览」标注消失、历史/收藏点击打开旧 id（404），刷新一次才恢复。

另外 `settings` 表的 `lastSeriesId` 存的是系列 id，不是表主键，原实现只迁移五张表，这个值会一直指向旧 id。

## 改动

- `web/src/main.ts`：把两者串成一条链，`applyPendingIdMap` 完成（含失败/无映射）后再 `useLibraryStore().initialize()`；不再单独提前触发。`initialize()` 本身吞异常，链上再兜一层 `catch`，不会阻塞首屏。
- `web/src/utils/idMigration.ts`：新增 `migrateSettingValue()`，把 `settings.lastSeriesId` 按映射改写；类型用窄接口 `SettingTableLike`，不引入整表泛型。
- `test/web/id-migration.test.ts`：seed 增加 `lastSeriesId`，断言迁移后值为 `new-series`、计数从 5 变 6。

## 验证

- `pnpm exec vitest run server/test/video.test.ts test/web/id-migration.test.ts`：23 例通过。
- `pnpm --filter web type-check` 通过。
- 全量 `pnpm exec vitest run`：106 文件 / 953 例通过。

## 备注

`useLibraryStore().initialize()` 内部有 `initializing` 幂等，`markViewed()` 也会 `await initialize()`，因此这条链不会与播放中写入抢跑。播放器偏好（音量、字幕开关）不依赖 id，仍保持并行读取。
