# 主季可指向合并成员的季（跨系列指针）

## 背景

上一批把主季候选放宽成「有资料可投影的季」，但候选人仍只取**本系列**的 `seasons`。
实库里的现实是：一部动画的第二季常常是**另一个系列**（独立目录 `F:/动画/… 第二季`），
只通过 `mergedIds` 在详情页合并展示。于是出现了用户直接质问的场景：

```
乡下大叔成为剑圣      seasons: [ 正片 ]      mergedIds: ["359631cf…"]
乡下大叔成为剑圣 第二季  ← 另一个系列，页面上下两块季面板都属于它
```

页面上明明两块季、两个都同步过 Bangumi，主季却「没有可切换的对象」——因为候选只搜本系列。
`merge` 是展示聚合，不改变归属，这个限制在数据模型里是真实存在的；用户要求跨系列可选。

## 做了什么

### 1. 归属与解析

- `Series.ownsSeason(season)`：本系列 **或** `mergedIds` 里的系列（沿合并组走一层）；
- `Series.resolveMainSeasonSource()`：先在本系列找指针，找不到再按 `mergedIds` 顺序找成员，
  把季配置解析成 `MainSeasonSource`（纯数据）。`mainSourcePromise` 缓存，五个投影字段共用；
- `Series.getMainSeason()`：找不到本系列的季时，改用 `Series.getSeasonById()` 拿成员系列下的
  季实例——**写入因此仍落在那一季自己的文件里**，两个系列各存各的资料；
- `MainSeasonSource.defaultTitles` 是列表：季目录名 + （跨系列时）所属系列标题。
  成员季的标题通常是同步写进去的「XX 第二季」，等于它所属系列的名字，不算「这一季自己的名字」，
  所以**不会把合并组的标题、首页卡片标题改成「XX 第二季」**；简介/日期/类型/状态照常覆盖。

### 2. 缓存失效（跨系列）

`Season.write() / mutate()` 原来只通知 `this.series.invalidateProfile()`，主系列在另一个对象上，
合并页的页头会一直停在旧值。新增 `data/main-season-hold.ts`：季 id → 持有者登记表，
`setMainSeason()` / `getMainSeason()` 登记，写季时 `notifyMainSeasonHolders()` 通知，
`Series.clearCache()` 时撤销。放在独立模块是因为 `season.ts` 只 `import type { Series }`，
反向依赖会形成运行时循环。

### 3. 接入 `field()` 的异步派生

跨系列解析要读另一个系列的文件，投影不再是同步计算。`Entity` 的 `FieldReaders` 类型放宽为
`(store) => V[K] | Promise<V[K]>`，`field()` 的 `.then` 自动拍平，字段缓存与 getter 契约不变。

### 4. 接口

`PUT /data/series/:seriesId/main-season` 的归属校验换成 `ownsSeason()`，
错误文案「主季必须是本系列或合并组内的季」；「有资料」判据额外把成员系列名算作默认标题，
与投影保持同一套规则。

## 验证

- `server/test/video.test.ts` 新增用例：合并成员季设为主季 → 投影取到它的简介/日期/状态、
  标题仍是主系列标题；经系列端点改简介 → 写进成员季文件且主系列投影立即更新；切回本系列季恢复正常；
- `test/server/main-season.test.ts` 补「成员季标题等于所属系列名时不当自有标题」用例；
- 只跑关联文件（用户要求不全量跑）：`vitest run test/server/main-season.test.ts server/test/video.test.ts`；
  双端 `tsc` 通过。

## 未验证

- 成员季所属系列本身有主季、且那个主季又是本系列的另一季这种双向指针没有做（数据上可能构造，
  但产品语义不成立，未加限制也未测试）。

## 主要文件

- `server/data/main-season.ts`、`server/data/main-season-hold.ts`（新增）
- `server/data/series.ts`、`server/data/season.ts`、`server/data/entity.ts`
- `server/controller/SeriesController.ts`
- `shared/season-profile.ts`（判据接受多个「默认标题」基准）
- `server/test/video.test.ts`、`test/server/main-season.test.ts`
