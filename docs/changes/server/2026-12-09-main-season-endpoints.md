# 系列字段端点改投主季 + main-season 切换端点

## 背景

上一批把系列展示字段做成主季的投影，但写入入口还在系列上：「改系列标题」写的是系列自己的
配置，投影层永远不会用到它（主季有值时以主季为准），于是详情页改标题看起来「没生效」，
两份数据重新分叉。这一批把写入口也收口到主季。

## 做了什么

1. **`PUT /data/series/:seriesId/main-season`**：切换主季。返回投影后的系列摘要，
   前端切换完直接刷新页头，不需要再拉一次详情。
2. **五个字段端点内部转投主季**：`title` / `description` / `date` / `status` / `types`（含
   `add|remove|set`）路径、入参、返回都不变，实现从 `series.updateX()` 换成
   `season.updateProfile({...})`；`removeDate` → `updateProfile({ date: null })`、
   `deleteStatus` → `updateProfile({ status: 0 })`。
3. **没有主季一律 400**：`mainSeasonOf()` 统一判断并抛「系列还没有主季，请先在季上绑定
   Bangumi 条目」。此时详情页控件也是只读的，前后端判断一致。
4. **`Series.getMainSeason()`**：指针命中时返回季实例，空/悬空返回 `undefined`；
   `setMainSeason()` 改为复用它，去掉重复的遍历。
5. **schema**：`seriesMainSeasonSchema` 只接受非空 `seasonId` —— 接口不提供「取消主季」，
   唯一出口是删除该季目录（指针悬空后投影回落系列自身字段）。

## 语义细节

- 标题端点仍接受空串：数据层把空标题还原成**季目录名**，投影层再把「标题 = 季目录名」
  判为未设置，于是系列显示自己的默认标题（目录名）。返回值 `await series.title` 是投影后的
  实际标题，前端据此覆盖本地值。
- 类型端点的 `add / remove` 在季的当前值上计算（`updateProfile` 负责去重），
  保存等的是**该季所属系列**，而不是请求路径上的系列。
- 主季只能指向本系列、且已绑定条目的季（`setMainSeason` 校验），所以写入口落到的季
  一定属于当前系列。

## 兼容

- 接口路径与入参完全不变，前端 `api/series.ts` 一行不用改。
- 老数据没有主季：五个端点会返回 400（详情页控件只读），这是设计后果，不是缺陷。
- 数据层的 `Series.updateTitle()` 等方法暂时保留：`library/create.ts` 与 `bangumi/sync.ts`
  还在用，等它们改成写季后一并删除。

## 验证

- `test/server/series-fields.test.ts`：新增 `seriesMainSeasonSchema` 的接受与拒绝边界（空串、
  纯空白、缺失、非字符串）。
- `server/test/video.test.ts`：新增「系列字段写入转发到主季」——无主季时拒绝且不写库、
  设为主季后系列端点实际改写的是季标题、`main-season` 端点返回
  `{ id, mainSeasonId, title }` 三项投影后的值。
- 全量 `vitest` 140 文件 / 1334 例通过；`tsc`、`web type-check`、`oxfmt`、`check-undefined` 通过。

## 主要文件

- `server/controller/SeriesController.ts`（`main-season` 端点、`mainSeasonOf()`、五个端点转发）
- `server/data/series.ts`（`getMainSeason()`）
- `server/src/schema/series-fields.ts`（`seriesMainSeasonSchema`）
- `server/test/video.test.ts`、`test/server/series-fields.test.ts`
