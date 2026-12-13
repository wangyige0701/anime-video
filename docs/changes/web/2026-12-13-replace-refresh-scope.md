# 换源的刷新范围与成功提示去重

复查这一批（换源、合并同步、回收站）时发现的四处前端遗漏。都属于「功能已经能用，
但某条分支没走到位」，不是新功能。

## 一、合并成员的系列缓存没有被刷新（换源/上传/同步都要）

详情页 `handleReplaced()` 只 `refreshSeries(seriesId)`（主系列），随后 `loadMembers()`
用 `getSeriesDetail(memberId)` 读成员自己的缓存——**换源落在合并成员的季上时**，
成员系列缓存里还是旧集 id，那一季仍显示换源前的文件名与集数，也就是用户报过的
「换完没刷新」在成员季上重现。

`handleApplied()`（Bangumi 同步写入后）本来就已经逐个刷新成员，换源与上传这两条路漏了。
改法：抽出 `refreshMergedMembers(current)`，三处共用：

- `handleReplaced()`：主系列刷新后、`loadMembers()` 前；
- `reloadSeriesAfterUpload()`（上传 / 占位填充 / 下载入库）：新集落在成员季时，
  不重取成员会「少显示一集」；
- `handleApplied()`：替换原来内联的 `Promise.all`。

单个成员失败不阻断：`catch(() => null)`，`loadMembers()` 本身也会跳过读不到的成员，
不该让整页刷新失败。

## 二、换源成功提示重复，且文案不看 `trashed`

`DetailSeason.replaceFromSeasonFile()` 成功后自己弹了一句「已换成该文件作为片源，
旧文件已移入回收目录」；详情页与季页的 `handleReplaced()` 还会再弹一条，文案按
`info.trashed` 区分「已入回收目录 / 移动失败留在原处」。

结果是两句重复提示，而且第一句在 `trashed: false`（旧文件移动失败、仍留在季目录）时
与事实相反。改法：删掉季组件里的 `ElMessage.success`，提示交给宿主统一给。

## 三、刷新失败会变成未捕获的 rejection

两个 `handleReplaced()` 都直接 `await refreshSeries()`。请求失败时数据已经写进库，
但页面不更新、也没有任何提示，只在控制台留一条 unhandled rejection。
改成 `.catch(() => null)` 后提示「片源已更换，但页面数据刷新失败，请手动刷新」并返回——
用户至少知道该手动刷一次，而不是以为换源失败又重试一次。

## 四、回收站批量删除中途失败后列表不刷新

`TrashSettingsCard.deleteByKeys()` 原来在循环之后才 `load()`。某一批失败时前面几批
**已经删掉了**，列表却还是旧的，用户会对着已经不存在的文件反复点删除，每次都报「删除失败」。
把 `load()` 放进 `finally`：成功、部分成功、失败都重新拉一次列表。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build-only` 通过。
- `pnpm exec vitest run test/server/library-trash.test.ts test/server/replace-local.test.ts` 通过。
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。
- **没有在真实库上跑换源**：会移动视频并把集 id 改掉；刷新路径靠代码核对（成员缓存
  来自 `Series.getSeriesDetail()` 的命中缓存行为）+ `handleApplied()` 的既有实现对照。

## 边界

`handleDownloadPlaced()` 走的也是 `reloadSeriesAfterUpload()`，因此一并覆盖了
「下载入库落在成员季」的情况；它自身的 `applyIdMap` 逻辑没有改动。
