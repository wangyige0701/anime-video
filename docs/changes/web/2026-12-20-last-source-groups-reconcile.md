# 上次来源校正接入站点字幕组列表，并修正缺 id 时提前返回

- 日期：2026-12-20
- 模块：web
- 类型：修复

## 背景

上一轮新增 `reconcileLastSource(record, items, groups)` 时预留了站点字幕组列表参数，但 `SourceSearchDrawer.vue` 调用时只传了 `record` 与 `items`，`groups` 始终为空：

- 旧记录的 `subgroupId` 对应组在当前搜索结果里没有条目（按组 RSS 失败或该组暂无新条目）时，无法按站点组列表把旧组名校正/补齐；
- `groups` 分支实际上成了无法触发的死代码。

另外，`reconcileLastSource()` 里「条目有同名 `subgroupName` 但缺 `subgroupId`」时会直接 `return null`，即使传入站点组列表能补 id，也被提前返回挡住。

## 目标与取舍

- 抽屉保存本次搜索返回的 `groups`（`{ id, name }`），`groupOrder` 改为由它 `computed` 派生名字列表，避免再存一份顺序；
- `reconcileRememberedSource()` 把 `groups` 传给 `reconcileLastSource(record, items, groups)`；搜索失败时清空，避免沿用上一次结果；
- 同名条目缺 id 时不提前返回，继续按 `siteNames` / 前缀映射补 id；
- 分组、tab 排序与「上次」角标逻辑不变。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/library/SourceSearchDrawer.vue` | 保存 `siteGroups`；`groupOrder` 改为由它派生；搜索失败清空；校正时传入 `siteGroups` | 让预留的 `groups` 参数在真实链路生效 |
| `web/src/utils/lastSource.ts` | 同名条目缺 id 时不再提前返回，继续按站点组列表补 id | 修正 `reconcileLastSource()` 的短路逻辑漏洞 |
| `test/web/last-source.test.ts` | 新增无条目/条目缺 id 时按站点组列表校正的用例 | 锁住修复场景 |
| `docs/modules/web/source-search.md`、`web/AGENTS.md` | 更新校正入参与站点组列表作用说明 | 与实现同步 |

## 行为变化与兼容性

- 记录数据结构、存储键与接口不变；
- 有站点组列表时，即使当前结果里没有该组条目也能把旧的 `subgroupId` / `groupName` 对齐到站点当前显示名；仍拿不到对应关系时保持原记录不动（不猜、不覆盖）。

## 验证

- `pnpm exec vitest run test/web/last-source.test.ts`：7 项通过；
- `pnpm exec vitest run`：全量 169 个测试文件、1624 项通过；
- `pnpm --filter web type-check`、`pnpm --filter web build-only`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。

## 关联文档

- `docs/modules/web/source-search.md`
- `web/AGENTS.md`
- 前序记录：`docs/changes/web/2026-12-20-last-source-reconcile.md`
