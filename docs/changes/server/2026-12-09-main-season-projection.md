# 系列展示字段改为主季投影（数据层）

## 背景

原来的设计把 Bangumi 元数据（标题 / 简介 / 上线时间 / 类型 / 状态）写在**系列**上：
`bangumi/sync.ts` 的 `applyChangeSet()` 直接 `main.updateTitle()` 等五个方法，系列级三段接口
（`/data/series/:seriesId/bangumi/*`）是详情页的默认入口。季层虽然早就有 `subjectIds` 与季级三段接口，
但真实库里**一个季都没绑过**（5 个库实测 108 系列 / 209 季，`subjectIds` 全空，系列层有资料的 86 个）。

用户要求改成：同步只针对季，系列的展示字段是「主季」的投影，不再手工维护第二份数据。
最初的方案是删掉系列字段、把老资料下沉到主季，但那要求一次性迁移（86 个系列），
而且「删除主季后恢复原系列数据」在覆写方案下根本做不到 —— 原值已经被盖掉。

最终方案：**系列字段保留不动，只加一个指针 `mainSeasonId`，读取时投影。**

## 做了什么

1. **只存指针**：`Series.mainSeasonId`（缺省 `''`）。它是「系列展示字段的来源季」，
   配置里系列的五个字段永远不被同步或切换改写，只是「默认值」。
2. **读时投影**：新增 `server/data/main-season.ts`，五个纯函数按字段逐一判定 ——
   主季设置过就取主季、没设置就回落系列自身默认值。
3. **逐字段掩码**（关键在标题）：季标题的默认值是季目录名（`第 1 季`），所以
   `isSeasonTitleSet()` 要求「非空 且 ≠ 季目录名」才生效；否则同步一个只填了集标题的条目，
   首页卡片标题就会变成「第 1 季」。日期要求年月都有、类型要求非空、状态要求 `≠ 0`（哨兵）。
4. **缓存失效只有一处**：季的所有字段写入都收敛在基类的 `write()` / `mutate()`，
   `Season` 覆写这两个方法后通知父系列 `invalidateProfile()`（只丢五个投影字段的缓存，
   不整块 `invalidate()` —— 那会连季关系一起重建）。为此 `Entity` 增加 `invalidateField()`。
5. **指针变更同时失效投影**：`setMainSeason(seasonId)` 校验「属于本系列 + 已绑定条目」后写指针
   再手动失效投影；`clearMainSeason()` 供删除季的内部流程使用，接口层不提供「取消主季」。
6. **不迁移、不升版本**：老数据没有该字段 → 读自身默认值，显示与改造前逐字一致；
   指针悬空（手改配置）在投影层静默回落自身，不影响页面。

## 兼容

- `library.json` 不动，不需要备份、dry-run 或版本号变更。
- 悬空指针不做智能补位（不自动改指到别的季）：用户要求「删主季就恢复默认，不要兜底」。
- 系列图集、合并组关系（`mergedIds` / `mergedSeasonOrder` / `mergedImageOrder`）完全不参与投影。

## 验证

- `test/server/main-season.test.ts`（13 例）：指针命中 / 悬空 / 空三种情况，五个字段的覆盖与回落，
  标题默认值判定，日期完整性判定。
- `server/test/video.test.ts` 新增「主季投影」用例：真实库夹具上验证
  「无主季读自身 → 未绑定时拒绝设主季 → 设为主季后五字段跟随 → 季改标题后系列跟着变
  （缓存失效）→ 清空指针恢复自身默认值」。
- 全量 `vitest` 140 文件 / 1331 例通过；`tsc`、`web type-check`、`oxfmt`、`check-undefined`、
  `check-vue-tags` 全部通过。

## 主要文件

- `types/videos.d.ts`（`Series.mainSeasonId`）
- `server/data/main-season.ts`（新增，投影规则）
- `server/data/{series,season,entity}.ts`（指针、readers、失效链）
- `web/src/data/series.ts`（字段与请求状态，本批只接数据层）
- `test/server/main-season.test.ts`、`server/test/video.test.ts`
