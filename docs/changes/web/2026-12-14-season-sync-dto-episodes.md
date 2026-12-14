# 季详情同步 Bangumi 后集列表不刷新

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 现象

系列页同步 Bangumi 后集标题、类型与集号都会更新；季详情页同步完成后，季标题、简介与图集变了，
**集行还是同步前的样子**：标题没换、集号没补、类型没变。

## 原因

两级的收尾方式不同：

- 系列页 `BangumiSync.vue` 在 `apply` 成功后 `refreshSeries(seriesId)`，它会删掉 series/season/episode
  三层 cache 再重新装配，页面拿到的是重新构造的集实例。
- 季页 `SeasonBangumiSync.vue` 的 `applied` 不带数据（季级 `apply` 只回「写了哪些字段」），
  页面自己 `getSeasonById()` 重取后调用 `Season.syncFromDto(dto)`。但该方法只调 `applyDto()`，
  而 `SeasonValue = Omit<ISeason, 'episodes'>`——`applyDto()` 按 `Object.keys(this.values)` 覆盖字段，
  **集列表根本不在其中**，`setEpisodes()` 从来没人调用。

`Season` 与 `Episode` 都按 id 缓存，`new Season(dto)` 只会返回旧实例，所以页面既不会自动更新，
也不能靠「再 new 一次」拿到新值。结果是季字段新、集列表旧。

## 方案

- `Season.syncFromDto()` 在写季字段之后，用 DTO 重建集列表：`season.episodes.map(Episode.fromDto)`。
  DTO 没带 `episodes` 时保持现有集，不清空。
- `Episode` 新增静态 `fromDto()`，并把构造函数的归一化（`kind` 兜底、集号与区间的
  合法性、`sourceId` 空串）收进私有 `writeDto()`，构造与写回走同一份规则。
  `fromDto()` **复用缓存实例并就地覆盖**，不新建对象：播放列表、关系 bind cache 以及别处持有的
  引用都指向同一个集对象，换实例会让它们停在旧值。
  只保留静态入口：`Season` 重建集列表用的是它，实例级再挂一个 `syncFromDto` 没有调用者。

## 验证

- `test/web/season-sync-dto.test.ts`（新增 3 例）：季字段与集列表一起更新（标题 / 类型 / 集号 / 区间）、
  集顺序按 DTO 重建且缓存实例复用（`toBe` 同一对象）、DTO 缺集列表时不清空。
  改前这 3 例中前两例失败（集标题与顺序都没变），改后全通过。
- 真实页面（季 `c0a3e876…`「BanG Dream! YUME∞MITA」，13 集）：把首集标题改成「本地旧标题」后
  行显示旧值，再调 `syncFromDto(真实季 DTO)`，行恢复为「MewType」、集号 1、行数仍 13——确认
  `setEpisodes()` 的触发能一路传到 `DetailSeason` 的行渲染。
- `test/web` 60 文件 599 例通过；`vue-tsc` 无报错。

## 影响面

- 仅季详情页的同步收尾路径受影响：系列页走 `refreshSeries`，不经过 `syncFromDto`。
- 同一实例就地更新也顺带修掉了「同步后回系列页仍看到旧集标题」——系列页缓存的季与集是同一批对象。
