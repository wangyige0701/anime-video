# 首页条目生成地基：按系列 / 按季的纯逻辑层

## 背景

设计 `02` 5.1 要求首页支持「按季」展示：独立季单独成卡，成员季标注所属主系列，字段为空时回落系列主节点。
这条规则牵涉筛选、排序、分页、时间轴与两张卡片，必须先有一个唯一的纯函数实现，否则每个组件各算一遍，
「列表有日期、详情空白」这类分叉一定会出现。

本轮只落地纯逻辑层与测试；组件接线（`IndexList`、`IndexFilterBar`、`IndexTimeAxis`、`SeasonCard`）
单独一批，避免把 2600 行首页组件的改动和规则实现混在一个提交里。

## 改动

- 新增 `web/src/utils/entries.ts`：
    - `normalizeDisplayMode()` / `INDEX_DISPLAY_MODES`：展示方式白名单，脏值回落 `series`；
    - `buildMemberToMain()`：由主系列的 `mergedIds` 反推成员归属；
    - `buildEntries(list, mode)`：
        - `series`：主系列每个一条，成员不出；
        - `season`：主系列在「无季」或「存在并入系列的季」时保留系列条目；成员系列永不出系列条目但独立季成卡；
        - 挂靠到有效独立季的季不单独成卡，也不触发系列条目；
    - `entryOfSeason()`：`description / date / types / status` 空值回落系列，封面按「季 → 系列 → 同系列其它季」；
    - `buildEntryPage()`：展开 → 复用 `applySeriesQuery()` 过滤排序 → 截取。
- 新增 `test/web/entries.test.ts`（14 例）：两种模式条目集合、单季独立、成员季归属与角标、
  挂靠季、字段与封面回落、关键词匹配季资料、按日期倒序分页、展示方式脏值回落。
- 新增 `docs/modules/web/entry-display.md`，明确「纯逻辑已实现、组件未接线」的当前状态。

## 验证

- `pnpm exec vitest run test/web/entries.test.ts`：14 例通过。
- `pnpm --filter web type-check` 通过。
- 全量 `pnpm exec vitest run`：107 文件 / 976 例通过。

## 备注

`IndexEntry` 同时带 `id` 与 `key`：`id` 是查询层 `SeriesQueryItem` 的约定，`key` 是卡片主键。
季条目两者都等于季 id，系列条目等于系列 id，不需要调用方自己判断。
