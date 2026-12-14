# 详情页刷新：打对系列、刷新后重取、成员一并刷新

## 问题

一天里连着三个都指向同一个按钮——左上角「刷新当前系列」。

1. **季详情页刷新扫错了目录。** `GlobalActions` 在详情页固定用 `playerStore.seriesId` 作为刷新目标，而季页的这个值是**播放记录用的主系列**（合并关系里的主系列，如 `I:\番剧\BanG Dream!`），不是这一季的归属系列。实测在 YUME 季页点刷新，发出的是 `POST /data/series/refresh/f85e…`，而这一季的 `seriesId` 是 `fe8a…`：扫描的是另一个目录，这一季里新下载的第 13 集永远不会出现。
2. **刷新接口成功，页面不重取。** `Series.refreshSeries()` 会先删掉系列/季/集缓存再重拉，返回的是**新实例**；页面手里的 `series`/`season` 还是旧对象，不会自己更新。系列页与季页都如此。
3. **合并进来的成员系列不随主系列刷新。** 服务端 `refresh/:seriesId` 只重扫这一条系列（`Series.updateSeries(seriesId)`），成员的目录是独立的，不会被扫到。系列详情页一屏展示主系列 + 成员的季，刷新后成员的季停在刷新前。
4. **季级同步弹窗首次没有检索参数。** `SearchScope` 的顶部一栏只在 `isSeries` 时渲染，季级必须先点「开始同步」搜一次，之后才在匹配步骤右侧看到「搜索范围」——想先调页数再搜做不到，与系列级也不一致。
5. **补充说明入口与同行控件不是一类东西。** 收起态的「补充说明（可选）」是 `el-button text`，带 11px 内边距、主色文字、hover 底色与焦点描边；同一行右侧的「搜索范围」是无内边距的 12px 弱灰文字。两者并排时一眼就能看出不是一套。

## 方案

**刷新目标由页面声明**（`web/src/stores/video.ts`）：

- 新增 `refreshTargetId` 与 `setRefreshTarget()`。系列页进页面时设成 `series.id`，季页设成 `season.seriesId`（归属系列）。
- `GlobalActions` 改成 `videoStore.refreshTargetId || playerStore.seriesId`：页面对自己的展示范围最清楚，播放作用域只作兜底。主系列推给播放记录这一点不变——季页 `play()` 本来就显式用主系列写记录。

**刷新完成要广播**（`web/src/events/refresh.ts`）：

- 事件表新增 `refreshed: { seriesId }`，`GlobalActions` 在详情页刷新成功后发出。
- 系列页监听：`getSeriesDetail()` 重取（缓存已换新，命中新数据）→ `refreshMergedMembers()` 逐个刷新 `mergedIds` → `loadMembers()` 重建季列表。
- 季页监听：只认自己归属系列的 id，`getSeasonById()` 重取后整体替换 `season` 实例，并重取归属系列更新页头。
- 两边都在 `onBeforeUnmount` 里 `off`，避免离开页面后还改已卸载的状态。

**成员刷新复用既有入口**：`refreshMergedMembers()` 早已存在（上传/换源后调），这里只是把刷新按钮也接进去——服务端按目录扫描，成员必须各扫一次，前端不能假设「刷了主系列就等于刷了全部」。

**检索参数对季级开放**：`SyncDialog` 顶部那一栏的条件从 `isSeries && step === 0 && !status.started` 改成 `step === 0 && !status.started`。季级的 `keywordOptions` 仍是空数组（没有合并成员可选），浮层里只出现页数与自定义关键词。

**补充说明入口改成原生按钮**：与 `SearchScope.scope-trigger` 用同一套写法（12px、`l-6`、`padding: 0`、透明底，hover / `:focus-visible` 只提亮到 `l-8`，`outline: none`）。仍用 `<button type="button">`，键盘 Enter 可展开。

## 影响面

- 季页刷新现在扫的是这一季的归属系列；被合并进别的系列的季也能刷出新文件。
- 系列页刷新会连带刷新所有成员（多几次 `POST /refresh`，成员多时耗时随之增加）。这是「一屏展示全部季」该有的行为：只刷主系列等于一半内容不更新。
- 刷新后页面会整体重取：季列表重建、当前展开的季保持不变（按 id 记忆），播放器不受影响。
- 详情页刷新不再依赖「刷新后手动切走再回来」。
- 季级同步弹窗首次就能看到「搜索范围」，与系列级一致。

## 验证

- 真实页面（3021），YUME 季页（`fe8a…`）：
  - 打开同步弹窗，未搜索时已出现「搜索范围 1 页」。
  - 点刷新，观测到 `POST /data/series/refresh/fe8a1137858fe2bde95743f14a62b763`（此前是 `f85e…`）；页面集数 12 → 13，新行显示季内序号 `13`（集号要等一次 Bangumi 同步才写入）。
- 合并系列页（`f85e…`，成员含 YUME 等 4 个）：点刷新观测到 5 个 `POST /refresh`（主系列 + 4 个成员），YUME 季显示 13 集。
- 补充说明按钮：`padding: 0`、`border: 0`、透明底、`12px`、文字 `l-6`，hover 提亮到 `l-8`、无底色；点击后按钮消失、`textarea` 出现。
- `vue-tsc`、`check-vue-tags`、`check-undefined`、`git diff --check` 通过；`test/web` 全量通过。

## 备注

匹配步骤的 `specialCount` 来自「文件名解析不出集号的文件数」：`[13END]` 这种最终话命名解析不到数字，会被统计成「1 个特别篇」，而库里这一集的 `kind` 仍是 `main`。这是既有口径，本次没动；看到这个数字时不必以为真的多了一个特别篇。
