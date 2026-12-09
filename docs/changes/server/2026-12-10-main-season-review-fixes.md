# 主季跨系列复查：成员变动失效、判据一致、死代码清理

## 背景

跨系列主季与弹层入口落地后按要求做全链路复查，发现四个会实际出错的漏洞与一批残留。

## 修的问题

### 1. 合并组变动后投影不重解析（会显示已脱离成员季的资料）

`resolveMainSeasonSource()` 的结果缓存在 `mainSourcePromise` 上，原先只在
`invalidateProfile()`（换指针、写季）时清掉。而**合并成员也是主季的候选来源**：

- `addMergedIds()` 加入成员后，指针若指向新成员里的季，投影仍返回旧结果；
- `updateMergedIds()`（脱离、规范化写回）移除成员后，指针指向的季已经不属于本组，
  投影应立刻回落到系列自身字段，但缓存还在。

两处补 `this.invalidateProfile()`。实测用例：把成员季设为主季并写进简介，
`detachSeries()` 之后 `main.description` 必须立刻变回系列自身值（不加就一直是成员季的）。

### 2. 配置原地改写后资料源没失效

`Series.invalidate()`（扫描对账、规范化后整块重派生）只重建季关系与字段缓存，
没清 `mainSourcePromise`。补上，否则一次刷新之后投影可能还挂着旧合并组的解析结果。

### 3. 前端候选判据与服务端不一致（会出现「选了没反应」的选项）

服务端判定「有资料」时把**成员季所属系列的名字**也算作默认标题，前端只拿季目录名比。
于是一个只有「XX 第二季」标题、别无资料的成员季会出现在列表里，点下去服务端 400
「主季必须有资料」，或者切完页头一字不变。

`MainSeasonSource` 增加可选的 `ownerTitle`，`isMainSeasonSelectable()` 把它并入默认标题；
父组件用 `groupTitleOf` 把成员系列名填进去（本系列的季留空）。

### 4. 改系列标题后，成员主季的本地标题不同步

系列标题端点在有主季时写的是**主季标题**。数据层 `Series.updateTitle()` 只能同步
`this.seasons` 里的季实例，指针落在合并成员系列时同步不到，弹层里的选项名仍是旧标题。
页面层在 `updateSeriesTitle()` 之后按 `mainSeasonOf` 补一次 `syncTitle()`。

## 清理的残留

- `findMainSeason()` 已无生产调用（解析搬到 `Series.resolveMainSeasonSource()`），
  只剩自己的用例 → 删除，`SeriesProfileStore` 收窄成投影需要的五个字段；
- `MainSeasonSource.sort` 前端已改用展示顺序做兜底编号 → 删除；
- `setMainSeason()` 常见路径先查内存（`store.seasons`），只有跨系列才走
  `getSeasonById()`（会做目录存在性检查）；同步批量设主季时不再逐次碰文件系统；
- `Series.deleteCache()` 未撤销主季登记 → 补 `releaseAllMainSeasons()`，避免登记表留住旧实例；
- 共享判据模块的注释仍写着「传目录名」，改成「默认标题可以是多个基准」。

## 验证

- 只跑关联文件（用户要求不全量跑）：
  `vitest run test/web/season-profile.test.ts test/server/main-season.test.ts server/test/video.test.ts`
  → 3 文件 / 54 例通过（含新增的 4 个用例：脱离失效、ownerTitle 两种判定）；
- 双端 `tsc`、`check-undefined`（546 文件）、`check-vue-tags`、`oxfmt --check`（改动文件）通过；
- Edge + playwright-core：合并组 1920 / 长标题 1920·1080 的入口与弹层正常，console 0 warning / 0 error。

## 未验证

- 跨系列主季下编辑系列标题后的选项同步，只有类型与逻辑推演：实测需要往用户真实库写数据。

## 主要文件

- `server/data/series.ts`、`server/data/main-season.ts`、`shared/season-profile.ts`
- `web/src/utils/seasonProfile.ts`、`web/src/views/[seriesId]/[name].vue`
- `test/server/main-season.test.ts`、`test/web/season-profile.test.ts`、`server/test/video.test.ts`
