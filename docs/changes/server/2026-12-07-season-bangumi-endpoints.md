# 季级 Bangumi 三段接口

- 日期：2026-12-07
- 模块：server
- 类型：功能
- 涉及模块：Bangumi 同步编排、控制器、参数模式、测试、模块文档

## 背景

设计 `02` 2.2 要求季详情页能「只处理这一个季」：只搜这一季的条目、只生成这一季的资料 diff、
只写这一季。此前 `BangumiController` 只有系列级（合并组范围）的三段接口，季详情页要用就得
自己从系列级结果里挑出目标季，还得面对「返回里带着会被忽略的 `series` 段」这种误导。

## 目标与取舍

- **收窄范围，不复制实现**：季级不是第二套同步流程，而是给已有编排层换一个范围：
    - `readSeasonInput(season)` 抽出来自 `readLocalSeasons()` 的单季读取，`path` 只取季目录名
      （季级没有「两个系列都有正片」的歧义，加前缀只是噪音）；`readLocalSeasons()` 改为复用它。
    - `match` 直接调 `runMatch()`：关键词在系列标题 + 系列目录名之外再补季标题与季目录名
      （季标题常是「第一季」，单搜无意义，必须与系列名一起用）。季级不接收成员关键词——
      合并组是系列级的概念，把别的作品的候选拉进来只会让模型挑错。
    - `preview` 复用 `runPreview()`，再由 `pickSeasonPreview()` 只返回这一季。季级不返回
      `series` 段：季级 `apply` 不会写系列字段，留着只会让调用方以为「顺手也能提交系列」。
    - `apply` 复用 `applyChangeSet()`，传「只含这一季所属系列」的组：请求体里没有 `series` 段，
      系列字段自然不会被写；`asEntry=false` 的并入目标要求同系列，组里也只需要这一个系列。
- **参数模式共用一份字段定义**：`seasonApplyShape` 同时供系列级 `seasons[]` 的每一项与季级
  `apply` 的整个请求体使用。分两处写会出现「确认页能提交、季详情页 400」这种字段范围分叉。
- **路径与体里的季 id 必须一致**：不一致说明前端把两个季的资料串了，写下去就是改错季，直接 400。
- **额度与进度按季键**：`hintLimiter` 与检索进度表都用 `seasonId` 作键，与系列级互不干扰。

## 涉及文件

| 文件                                                      | 改动                                                                                                 |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `server/src/integrations/bangumi/sync.ts`                 | 新增 `readSeasonInput()`（`readLocalSeasons()` 复用）、`SeasonPreviewResult` / `pickSeasonPreview()` |
| `server/src/schema/bangumi-sync.ts`                       | 抽出 `seasonApplyShape`；新增 `seasonBangumiMatchSchema` / `Preview` / `Apply` 三个模式              |
| `server/controller/BangumiController.ts`                  | 新增 `/season/:seasonId/bangumi/{match,preview,apply}` 三个端点                                      |
| `test/server/bangumi-season-scope.test.ts`                | 新增：单季输入、预览取季、季级写入不碰系列字段、排序校验整次拒绝、三个参数模式                       |
| `server/AGENTS.md`、`docs/modules/server/bangumi-sync.md` | 三段接口表补季级一行与「收窄范围」对照表                                                             |

## 行为变化与兼容性

- 系列级三个端点与形状完全不变；`bangumiApplySchema` 的字段集合与改前一致（只是改为引用共用形状）。
- 季级 `match` 的返回沿用 `MatchResult`（`seasons` 里只有一条），另带 `seasonId`。
- 季级 `preview` 返回 `{ seasonId, season, warnings, seriesId }`。
- 季级 `apply` 返回 `{ seasonId, profile, title, order, episodes, entry }`（即 `ApplyResult.seasons[0]` 的字段）。
- 季级写入仍走完整归属校验（并入目标必须同系列、非自身、本身已独立），失败整次不写入。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run`：109 文件 / 983 例通过（新增 8 例）。
- 手工：`GET /data/season/:id` 取真实季 id 后，接口路径与 `SeasonController` 的 `/season/:seasonId/...`
  共存无冲突（不同方法 + 不同子路径）；`match` 需要真实上游与设置，未在测试里出网。

## 未覆盖（后续批次）

- 前端季详情页与季级同步入口（本批次只交付服务端；页面属 P3 的下一批）。
- `apply` 的 `images` 引用写入：等图片下载/上传接口（P4）落地后再扩展，当前 `seasonApplyShape`
  没有 `images` 字段——季图集仍走 `PUT /season/:seasonId/images`。
