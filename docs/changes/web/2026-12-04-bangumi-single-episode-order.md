# Bangumi 同步：单集季不再误报「顺序将调整」

日期：2026-12-04
模块：web

## 现象

同步预览里，只要某个季只有一集，那一行一定显示红字「顺序将调整」，而旁边的勾选框同时是禁用的（写着「按预览顺序重排 1 集」，点不动）。季头部的「将更新 N 处」也会跟着多算一项。

## 排查

`diffPreview()` 里 `order` 字段是按 `same` 语义返回的（`true` = 与当前一致）：

```ts
order:
    !!local &&
    season.episodes.length > 1 &&
    sameOrder(season.episodes.map((e) => e.episodeId), local.episodeIds),
```

第三项 `length > 1` 的意图是「单集不用重排」，但它和 `sameOrder` 是串联关系，整条表达式在单集时得到 `false`。而 `false` 在 `same` 语义里表示「**有变化**」，于是：

- `PreviewStep.sameSeasonOrder()` → `false` → 红字「顺序将调整」；
- 勾选框被 `episodes.length < 2` 禁用，用户改不了；
- `seasonStatText()` 里 `(sameSeasonOrder ? 0 : 1)` 多计一项，「将更新 N 处」与实际下发不符（`createSelection` 同样带 `length > 1`，所以 `apply` 并不会真的下发 order）。

数据没有被写错，但提示全是反的，用户会以为同步漏了一项。

## 修复

单集（或零集）时重排直接算一致：

```ts
order:
    !!local &&
    (season.episodes.length < 2 ||
        sameOrder(season.episodes.map((e) => e.episodeId), local.episodeIds)),
```

`createSelection()` 不动：`!sameSeason?.order && season.episodes.length > 1` 在修复后仍是 `false`（默认不勾选重排），语义反而更直白了。

## 验证

`test/web/bangumi-sync.test.ts` 新增「只有一集的季按顺序不变处理」：构造单集预览 + 单集快照，断言 `diff.seasons[0].order === true`、`createSelection(...).seasons[0].order === false`。

修复前该用例失败（`expected false to be true`），修复后 40 例全绿。

### 未做的验证

本地没有配置 AI / Bangumi 密钥（`showBangumiSync` 为 false），无法在界面上真实走一遍预览步骤；本次结论来自纯函数测试与 UI 渲染逻辑的对照（`sameSeasonOrder()` 直接读取该字段）。
