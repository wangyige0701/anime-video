# 首页条目生成（按系列 / 按季）

`web/src/utils/entries.ts` 是首页「展示方式」的唯一实现：把系列列表 DTO 展开成卡片集合。
筛选、排序、分页、时间轴分组都只认这里的输出，**组件不再自己推导季字段或封面回落**。

> 状态：纯逻辑层已实现并有测试；首页组件（`IndexList` / `IndexFilterBar` / `IndexTimeAxis` /
> `SeasonCard`）尚未接线，属于同批次后续改动。

## 两种展示方式

`displayMode: 'series' | 'season'`，只存在 `INDEX_FILTER_STORAGE_KEY` 的 JSON 里，与
`mode`（时间轴 / 平铺）、`sortMode` 互不联动。脏值由 `normalizeDisplayMode()` 回落 `series`。

| 模式     | 条目生成                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------- |
| `series` | 每个主系列一条，无条件生成；成员系列不出                                                           |
| `season` | 主系列在「没有季」或「存在并入系列的季」时保留系列条目；成员系列永不出系列条目，但其独立季照常成卡 |

`season` 模式下「所有季都独立 → 不出系列条目」只用于避免同一部作品两张卡。挂靠到有效独立季的季
随那张季卡展示，不单独成卡，也**不**触发系列条目——只有 `hostSeasonId` 为空或指向无效季的季
才算「并入系列」。

## 字段与封面回落

- `title`：季用季标题（服务端已按目录名兜底），系列用系列标题；
- `description / date / types / status`：季为空（空串、空日期、空数组、`0`）时回落系列主节点。
  回落只影响展示、过滤、排序与时间轴分组，**不写回季数据**；
- 封面：季首图 → 系列首图 → 同系列任一有图季的首图；系列条目同理（系列首图 → 第一个有图的季）。

## 收藏与「上次看到」

季条目的 `mainSeriesId` 是合并组主系列：收藏与浏览记录的主键都是系列 id，若按成员系列落库，
按系列视图会把它排除，收藏内容会「消失」。卡片角标的 `hostTitle` 同样是主系列标题。

## 排序、过滤、分页

`IndexEntry` 是扁平的 `SeriesQueryItem`（`id / title / description / types / status / date`），
因此直接复用 `applySeriesQuery()` / `sortSeriesList()` / `groupSeriesByMonth()` / `paginateSeries()`。
关键词语义是「匹配条目自己的标题 + 简介」：季条目匹配季资料，不是系列字段。

`buildEntryPage(all, mode, keyword, query, page, pageSize)` 一次完成「展开 → 过滤排序 → 截取」，
首页与刷新管线都应走它；搜索页仍按系列（`buildIndexPage()`），不跟随 `displayMode`。

## 验证

`test/web/entries.test.ts` 覆盖：两种模式的条目集合、单季独立在两种模式下各 1 条、成员季角标与
主系列归属、挂靠季不成卡、字段与封面回落、关键词匹配季资料、按日期倒序分页。
