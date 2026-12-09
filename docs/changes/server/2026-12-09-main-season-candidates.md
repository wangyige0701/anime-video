# 主季候选口径放宽：从「已绑定 Bangumi」改成「有资料可投影」

## 背景

`PUT /data/series/:seriesId/main-season` 原本要求候选季 `subjectIds` 非空。这条约束来自
「切到一个没有数据源的季，详情页会立刻变成空资料」的担心，但它把口径绑到了**错误的前提**上：

- 季资料本来就不只来自 Bangumi。季的标题/简介/日期/类型/状态是独立的可编辑字段
  （`PUT /season/:id/profile`），手填的资料在投影里同样生效；
- 而全库 42 个多季系列里，`subjectIds` 非空的季是 **0 个**（旧版同步只写系列字段）。
  于是前端切换器的候选数永远 < 2，这个入口在任何页面都没出现过——功能写了，但不可达。

## 做了什么

### 1. 判据提到共享层

新增 `shared/season-profile.ts`：`isSeasonTitleSet()` / `hasSeasonDate()` / `hasSeasonProfile()`。

- `hasSeasonProfile()` = 标题不是默认值（≠ 季目录名）**或** 简介非空 **或** 日期年月齐
  **或** 类型非空 **或** 状态 ≠ 0，即「至少有一个字段会在投影时覆盖系列默认值」；
- 判据依赖**季目录名**（标题等于目录名就是默认值），所以由调用方显式传入：
  服务端手里的是目录名（`SeasonStoreStruct.path`），前端拿到的是绝对路径，自己取最后一段；
- 迁移自 `server/data/main-season.ts` 的三处纯函数，投影改为从这里 import，
  **不再保留第二份实现**——两处各写一遍，会出现「下拉里没有它、页头却显示它的资料」。

### 2. 接口层校验换判据

`SeriesController.updateSeriesMainSeason()`：`!(await target.subjectIds).length` →
`!hasSeasonProfile({ title, description, date, types, status }, target.getSeasonName())`，
错误文案改成「主季必须有资料（标题、简介、日期、类型、状态至少填一项）」。

数据层（`Series.setMainSeason()`）仍然只校验「属于本系列」：新建系列的季可能还没有资料，
但它本来就是系列资料的真实来源；产品约束留在接口层。

## 验证

- `pnpm exec vitest run test/server/main-season.test.ts server/test/video.test.ts`
  （新增 `hasSeasonProfile` 用例；接口用例改为「清空资料被拒」「只清 `subjectIds` 仍可设主季」）；
- 全量 `pnpm exec vitest run`：140 文件 / 1339 例通过；
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。

## 未验证

- 真实库里没有「已绑定 Bangumi 的季」，同步链路给季写 `subjectIds` 后再切主季的端到端流程
  仍只有类型与单测保证（这段逻辑本身未改动）。

## 主要文件

- `shared/season-profile.ts`（新增）
- `server/data/main-season.ts`（判据迁出，投影复用）
- `server/controller/SeriesController.ts`
- `server/test/video.test.ts`、`test/server/main-season.test.ts`
- `docs/modules/server/season-profile.md`
