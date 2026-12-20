# 首页条目生成（按系列 / 按季）

`web/src/utils/entries.ts` 是首页「展示方式」的唯一实现：把系列列表 DTO 展开成卡片集合。
筛选、排序、分页、时间轴分组都只认这里的输出，**组件不再自己推导季字段或封面回落**。

> 状态：已接线。首页 `IndexList` 用 `buildEntryPage()` 出数据、按条目渲染月分割线，
> 季条目走 `SeasonCard`；`IndexFilterBar` 的「展示」开关写 `displayMode` 并持久化；
> `IndexFilterDate` 的时间轴也按条目建刻度。搜索 / 收藏 / 历史仍按系列。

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

> 系列条目的 `title / description / date / types / status` 是**服务端投影后的值**（主季覆盖系列默认值，见
> `docs/modules/server/season-profile.md` 的「主季与系列投影」）。前端不需要再判主季，回落链只处理
> 「季字段为空 → 系列值」。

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
首页与刷新管线都走它（原先的 `buildIndexPage()` 已被它取代，随本轮一并删除）；
搜索页仍按系列（`Series.getSeriesByPage()` → `querySeries()`），不跟随 `displayMode`。

## 验证

`test/web/entries.test.ts` 覆盖：两种模式的条目集合、单季独立在两种模式下各 1 条、成员季角标与
主系列归属、挂靠季不成卡、字段与封面回落、关键词匹配季资料、按日期倒序分页。

## 卡片与交互

| 项目            | 系列条目                     | 季条目                                                           |
| --------------- | ---------------------------- | ---------------------------------------------------------------- |
| 组件            | `SeriesCard.vue`             | `SeasonCard.vue`                                                 |
| 卡片本体        | `EntryCard.vue`              | `EntryCard.vue`（同一个骨架）                                    |
| 叠层 / 拖拽合并 | 有（拖拽即合并）             | 无（卡片根节点带 `data-no-drag`，按下不起拖拽）                  |
| 所属系列角标    | 合并角标（成员数）           | 海报左下角显示所属系列标题，右侧避开收藏按钮；与卡片标题相同时不显示 |
| 收藏            | 系列 id                      | `mainSeriesId`（主系列，否则按系列视图里收藏会「消失」）         |
| 「上次看到」    | `lastViewed` 胶囊 + 海报白圈 | 同一套视觉，文案为「上次看到」                                   |
| 跳转            | `/<seriesId>/<name>`         | `/season/<seasonId>`（`entries.ts` 的 `entryTarget()` 唯一实现） |

卡片分三层，**同一件视觉只实现一次**：

| 文件             | 负责                                                                                                       | 不负责                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `EntryCard.vue`  | 海报 + 标题、悬停反馈、`last-viewed` 胶囊与海报白圈、右下角收藏/移除按钮、手机标题字号、`data-drag-visual` | 角标、叠层、多选、拖拽 —— 一律留给两个使用方   |
| `SeriesCard.vue` | 合并叠层、合并角标与成员面板、多选标记与选中遮罩、`dragging` / `drop-target` 状态；把 `data-series-id` 传给 `EntryCard` 根节点 | 卡片本体样式（改海报内部用 `:deep()`，不重抄） |
| `SeasonCard.vue` | 所属系列角标（`.host-badge`）位于海报左下方，右侧为收藏按钮留位；溢出的长标题悬停时连续循环滚动；把 `data-no-drag` 传给卡片根节点 | 其余全部复用 `EntryCard` |

收藏/移除事件在 `EntryCard` 里**不带载荷**：卡片不知道收藏主键是「系列 id」还是「合并组主系列 id」，
由使用方补上（季卡必须落到主系列）。`EntryCard` 只渲染 `overlay`（链接之前）与 `extras`
（链接与标注之后）两个插槽，角标与弹层的定位仍写在各自组件的 scoped 块里。

两种卡片的跳转目标都由 `utils/entries.ts` 的 `entryTarget()` 决定（季条目缺季 id 时退化为系列详情），
`IndexList` 不再自己拼路由。定位靠 `data-entry-id`（两种卡片都有，经组件属性透传落在 `EntryCard` 根节点）；拖拽命中靠 `data-series-id`，**由 `SeriesCard` 显式传给 `EntryCard` 根节点**（`EntryCard` 不知道系列 id，漏传会让首页拖拽合并整体失效），
首页「继续上次观看」的定位按 `mainSeriesId / seriesId / key` 三种匹配找第一张卡。
