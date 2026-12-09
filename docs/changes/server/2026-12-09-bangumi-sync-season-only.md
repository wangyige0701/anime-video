# 同步只写季：去掉系列字段段，主季自动建立与保护

## 背景

上一批把系列展示字段改成了主季的投影，但同步链路仍在写一份**自己的**系列资料：
`applyChangeSet()` 里 `main.updateTitle/Description/Date/Status/Types`，预览还会返回一个
`series` 段给确认页勾选。主季一旦绑定，这份数据就永远读不到，只会成为「编辑了但没生效」的
第二份真相。这一批把同步的写入面收窄到「季 + 主节点图集」。

同时修正上一批的一条过度约束：**没有主季时，编辑系列资料就是改系列源数据**。

## 做了什么

### 1. 没有主季时写系列自身字段

上一批在五个字段端点里对「没有主季」直接抛 400，理由是「投影源不存在」。但这会让两类系列
彻底失去编辑能力：还没绑任何条目的新系列、以及 86 个只有系列资料的老系列。

改成按指针分流，两条路径互斥：

| 状态 | 写入目标 | 读到的值 |
| --- | --- | --- |
| 有主季 | 主季（`season.updateProfile()`） | 投影出来的主季值 |
| 没有主季 | 系列自身（`series.updateTitle()` 等） | 系列自身字段 |

同一个指针决定走哪条，不会出现「一份资料写两处」：主季一旦绑定，系列自身字段就退化成
「删除主季后的回退值」，不再被写。

### 2. 主季的建立与约束

- **首次绑定自动成为主季**：`applyChangeSet()` 写完季的 `subjectIds` 后，若该季所属系列还没有
  主季就设为它。没有这条，同步成功但详情页毫无变化，用户只会以为同步没生效。
- **主季禁止解绑**：同步里把某季的 `subjectIds` 提交成空数组时，如果它正是主季 → 400。
  撤销的唯一路径是删除该季目录（指针悬空后投影自然回落系列自身字段）。
- **数据层不校验绑定**：`Series.setMainSeason()` 只校验「属于本系列」。新建系列时首季可能还没绑定，
  但它本来就是系列资料的真实来源；「候选季必须已绑定」是**切换器**的产品约束，
  放在 `PUT /series/:seriesId/main-season` 里校验。

### 3. 同步链路去掉系列段

- `ApplyInput.series` 只剩 `images`：主节点图集是系列自己的资源（不是任何季的投影），保留；
  标题/简介/日期/状态/类型全部删掉。
- `PreviewResult.series`（`PreviewSeries`）删除：预览不再产出系列资料，确认页也就没有
  「系列字段」这一组可勾选，避免「勾了却写不进去」。
- 前端同步对话框：`ProfileStep` 的分组标题从「系列信息」改成「系列封面」，只留封面行；
  `BangumiSeriesSelection` 与 `selection.series` 全链路删除；页脚汇总的「系列字段 N」随之消失。

### 4. 新建流程写季而不是写系列

`createSeries()` 不再写系列字段（原来用 `seriesProfile` 覆盖主节点），改为把抽屉里填的资料
写进首季、再把首季设为主季；`createSeason()` 在系列尚无主季且新季绑了条目时同样设为它。

## 兼容

- 老数据零影响：没有 `mainSeasonId` 的系列，编辑继续走系列自身字段，显示与改造前一致。
- 同步接口的季级/系列级路径不变；`apply` 的 `series` 字段仍在，但只接受 `images`。
- 主节点图集的下发、预填、diff 都不变（`bangumiImagePick.ts` 未改）。

## 验证

- `server/test/video.test.ts`：「没有主季写系列自身字段（季不被写）→ 设为主季后写季」、
  「切换端点仍要求候选季已绑定」、「指向别的季被拒」。
- `test/server/bangumi-merge-scope.test.ts`：成员季的同步只写该季，主系列标题不再被写。
- `test/server/bangumi-season-scope.test.ts`、`test/server/bangumi-sync.test.ts`：假系列补上
  `mainSeasonId` / `setMainSeason`，其余 90 例照常通过。
- `test/web/bangumi-sync.test.ts`（46 例）与 `test/web/season-bangumi-sync.test.ts`（7 例）：
  删掉系列字段相关的勾选/提交/统计/快照断言，快照的 `series` 只剩 `images`。
- 全量 `vitest` 140 文件 / 1331 例；`tsc`、`web type-check`、`oxfmt`、`check-undefined`、
  `check-vue-tags` 全部通过。

## 主要文件

- `server/src/integrations/bangumi/sync.ts`（删系列段、主季自动建立、禁解绑）
- `server/src/schema/bangumi-sync.ts`（`apply.series` 只剩 `images`）
- `server/src/library/create.ts`（写首季 + 设主季）
- `server/controller/SeriesController.ts`（按指针分流，切换端点补绑定校验）
- `server/data/series.ts`（`setMainSeason` 只校验归属）
- `web/src/utils/{bangumiSync,seasonBangumiSync}.ts`、`web/src/@types/bangumi-sync.d.ts`、
  `web/src/components/detail/bangumi-sync/{useBangumiSync.ts,ProfileStep.vue,SyncDialog.vue}`
